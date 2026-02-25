/**
 * Swiss Cottages Chatbot Widget
 * Auto-initializes when script loads
 * 
 * Version Management:
 * - If using chatbot-widget-loader.js: Update WIDGET_VERSION in the loader file only
 * - If loading directly: Update BUILD_TIMESTAMP here and use ?v=BUILD_TIMESTAMP in script tag
 * 
 * RECOMMENDED: Use chatbot-widget-loader.js - you only update version in ONE place!
 */

(function () {
    'use strict';

    // Isolate widget from WordPress plugin errors (like Smart Slider WebGL errors)
    // Wrap in try-catch to prevent external errors from breaking the widget
    try {
        // Suppress WebGL errors from other plugins that might interfere
        const originalConsoleError = console.error;
        console.error = function (...args) {
            // Filter out WebGL errors from Smart Slider and other plugins
            const errorMsg = args.join(' ');
            if (errorMsg.includes('WebGL') ||
                errorMsg.includes('smartslider') ||
                errorMsg.includes('shaderSource')) {
                // Silently ignore these errors - they're from WordPress plugins, not our widget
                return;
            }
            // Log other errors normally
            originalConsoleError.apply(console, args);
        };
    } catch (e) {
        // If error suppression fails, continue anyway
    }

    // Build timestamp - Only needed if loading this file directly (without loader)
    // Format: YYYYMMDD (e.g., 20240101 for January 1, 2024)
    const BUILD_TIMESTAMP = '20240101';

    // Version for cache busting
    const WIDGET_VERSION = BUILD_TIMESTAMP;

    class ChatbotWidget {
        constructor(config = {}) {
            // Configuration
            this.apiUrl = config.apiUrl || this.getApiUrlFromScript() || 'http://localhost:8000';
            // Validate and normalize apiUrl
            if (!this.apiUrl || this.apiUrl === '/' || this.apiUrl.trim() === '') {
                console.warn('Invalid apiUrl detected, using default:', this.apiUrl);
                this.apiUrl = 'http://localhost:8000';
            }
            // Remove trailing slash if present
            this.apiUrl = this.apiUrl.replace(/\/+$/, '');
            console.log('Chatbot widget initialized with API URL:', this.apiUrl);
            this.sessionId = this.getOrCreateSessionId();
            this.theme = config.theme || 'light';
            this.position = config.position || 'bottom-right';
            this.primaryColor = config.primaryColor || '#007bff';

            // State
            this.isOpen = false;
            this.isFullscreen = false;
            this.isLoading = false;
            this.messages = [];
            this.lastQuestion = null;

            // Voice agent configuration - auto-detect from API URL if not specified
            // Default to same domain as API (voice agent is routed through main domain on port 443)
            this.voiceAgentUrl = config.voiceAgentUrl || this.getVoiceAgentUrl() || this.autoDetectVoiceAgentUrl() || this.apiUrl || 'http://localhost:8000';

            // Voice recording state
            this.isRecording = false;
            this.isProcessingAudio = false;
            this.isWaitingForResponse = false;
            this.isPlayingTTS = false;
            this.voiceWebSocket = null;
            this.audioContext = null;
            this.audioStream = null;
            this.analyserNode = null;
            this.audioSource = null;
            this.audioBuffer = [];
            this.silenceTimer = null;
            this.currentAudio = null;
            this.voiceDetected = false;
            this.animationFrameId = null;
            this.waveformAnimationId = null;

            // Voice detection settings
            this.minRMSForRecording = 0.03;
            this.minConfidenceForRecording = 0.25;
            this.speechHistory = [];
            this.speechHistorySize = 15;
            this.minSpeechFrames = 4;

            // Interruption detection settings
            this.interruptionHistory = [];
            this.interruptionHistorySize = 8; // Reduced for faster detection during TTS
            this.interruptionConfidenceThreshold = 0.55; // Require 55% of frames to have speech (lowered for TTS)
            this.interruptionRMSThreshold = 0.10; // RMS threshold during TTS (balanced to filter echo but catch speech)
            this.interruptionMinDuration = 150; // Minimum 150ms of sustained speech (faster response)
            this.ttsStartTime = null;
            this.interruptionCooldown = 300; // Disable interruption for first 0.3 seconds of TTS (reduced)
            this.interruptionMonitorId = null;

            // Speech frequency detection (human voice: 300-3400 Hz)
            this.speechFreqLow = 300;
            this.speechFreqHigh = 3400;
            this.speechFreqThreshold = 0.25; // At least 25% of energy in speech frequencies (lowered for TTS)

            // Initialize
            this.initUI();
            this.bindEvents();
        }

        getVoiceAgentUrl() {
            const scripts = document.getElementsByTagName('script');
            for (let script of scripts) {
                // Check for voice agent URL in data attribute (from widget script or loader script)
                if (script.dataset && script.dataset.voiceAgentUrl) {
                    console.log('Detected voice agent URL from data attribute:', script.dataset.voiceAgentUrl);
                    return script.dataset.voiceAgentUrl;
                }
            }
            return null;
        }

        autoDetectVoiceAgentUrl() {
            // Use same domain and port as API URL (port 443/HTTPS)
            // Voice agent is now routed through the main domain on port 443
            if (this.apiUrl) {
                try {
                    const apiUrlObj = new URL(this.apiUrl);
                    // Use same protocol, hostname, and port (no separate port needed)
                    const voiceAgentUrl = `${apiUrlObj.protocol}//${apiUrlObj.host}`;
                    console.log('Auto-detected voice agent URL from API URL (same domain):', voiceAgentUrl);
                    return voiceAgentUrl;
                } catch (e) {
                    console.warn('Failed to parse API URL for voice agent detection:', this.apiUrl, e);
                }
            }

            // Fallback: try to detect from widget script location
            const scripts = document.getElementsByTagName('script');
            for (let script of scripts) {
                if (script.src && script.src.includes('chatbot-widget.js')) {
                    try {
                        const url = new URL(script.src);
                        const baseUrl = `${url.protocol}//${url.host}`;
                        console.log('Auto-detected voice agent URL from widget script:', baseUrl);
                        return baseUrl;
                    } catch (e) {
                        console.warn('Failed to parse script URL:', script.src, e);
                    }
                }
            }

            return null;
        }

        getApiUrlFromScript() {
            // Try to get API URL from script tag data attribute
            const scripts = document.getElementsByTagName('script');
            for (let script of scripts) {
                if (script.src && script.src.includes('chatbot-widget.js')) {
                    // Extract base URL from script src
                    try {
                        const url = new URL(script.src);
                        const apiUrl = `${url.protocol}//${url.host}`;
                        console.log('Detected API URL from script src:', apiUrl);
                        return apiUrl;
                    } catch (e) {
                        console.warn('Failed to parse script URL:', script.src, e);
                        return null;
                    }
                }
                if (script.dataset && script.dataset.apiUrl) {
                    const apiUrl = script.dataset.apiUrl;
                    console.log('Detected API URL from data attribute:', apiUrl);
                    return apiUrl;
                }
            }
            console.log('No API URL found in script tags, will use default');
            return null;
        }

        getOrCreateSessionId() {
            // Generate a new session ID on each page load (don't persist)
            // This ensures fresh chat history on every page refresh
            const sessionId = 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);

            // Clear any old session from backend when creating new session
            // This ensures backend doesn't have stale history
            this.clearBackendSession(sessionId);

            return sessionId;
        }

        async clearBackendSession(sessionId) {
            // Clear backend session to ensure fresh start
            // Use a dummy old session ID to clear any potential old sessions
            try {
                // Try to clear any existing session (ignore errors if session doesn't exist)
                await fetch(`${this.apiUrl}/api/chat/clear`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ session_id: sessionId }),
                }).catch(() => {
                    // Ignore errors - session might not exist, which is fine
                });
            } catch (error) {
                // Ignore errors - this is just cleanup
            }
        }

        toggleFullscreen() {
            // Don't allow manual fullscreen toggle on mobile - it's always fullscreen
            if (this.isMobileDevice()) {
                return;
            }

            const chatWindow = document.getElementById('chatbot-window');
            const widget = document.getElementById('chatbot-widget');
            const fullscreenBtn = document.getElementById('chatbot-fullscreen');
            const header = chatWindow?.querySelector('.chatbot-header');
            const headerTitle = header?.querySelector('h3');
            const headerActions = header?.querySelector('.chatbot-header-actions');

            if (!this.isFullscreen) {
                // Enter fullscreen
                chatWindow.classList.add('chatbot-fullscreen');
                widget.classList.add('chatbot-fullscreen-active');
                chatWindow.style.display = 'flex'; // Ensure it's displayed
                this.isFullscreen = true;
                document.body.style.overflow = 'hidden';

                // Update button icon to minimize
                if (fullscreenBtn) {
                    fullscreenBtn.innerHTML = `
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"></path>
                        </svg>
                    `;
                    fullscreenBtn.setAttribute('aria-label', 'Minimize');
                }

                // Force header visibility with inline styles
                if (header) {
                    header.style.display = 'flex';
                    header.style.visibility = 'visible';
                    header.style.opacity = '1';
                    header.style.position = 'relative';
                    header.style.zIndex = '10';
                    header.style.backgroundColor = 'var(--chatbot-bg-color)';
                    header.style.color = 'var(--chatbot-text-color)';
                    header.style.padding = '16px 24px';
                    header.style.borderBottom = '1px solid var(--chatbot-border-color)';
                }

                if (headerTitle) {
                    headerTitle.style.display = 'block';
                    headerTitle.style.visibility = 'visible';
                    headerTitle.style.opacity = '1';
                    headerTitle.style.color = 'var(--chatbot-text-color)';
                }

                if (headerActions) {
                    headerActions.style.display = 'flex';
                    headerActions.style.visibility = 'visible';
                    headerActions.style.opacity = '1';
                }

                // Ensure input container and textarea are visible
                const inputContainer = chatWindow.querySelector('.chatbot-input-container');
                const inputWrapper = chatWindow.querySelector('.chatbot-input-wrapper');
                const input = document.getElementById('chatbot-input');
                const sendBtn = document.getElementById('chatbot-send');
                const disclaimer = chatWindow.querySelector('.chatbot-disclaimer');

                if (inputContainer) {
                    inputContainer.style.display = 'block';
                    inputContainer.style.visibility = 'visible';
                    inputContainer.style.opacity = '1';
                }

                if (inputWrapper) {
                    inputWrapper.style.display = 'block';
                    inputWrapper.style.visibility = 'visible';
                    inputWrapper.style.opacity = '1';
                }

                if (input) {
                    input.style.display = 'block';
                    input.style.visibility = 'visible';
                    input.style.opacity = '1';
                }

                if (sendBtn) {
                    sendBtn.style.display = 'flex';
                    sendBtn.style.visibility = 'visible';
                    sendBtn.style.opacity = '1';
                }

                if (disclaimer) {
                    disclaimer.style.display = 'block';
                    disclaimer.style.visibility = 'visible';
                    disclaimer.style.opacity = '1';
                }

                // Update button icon to minimize (already done above)
            } else {
                // Exit fullscreen (minimize to small window)
                chatWindow.classList.remove('chatbot-fullscreen');
                widget.classList.remove('chatbot-fullscreen-active');
                this.isFullscreen = false;
                document.body.style.overflow = '';

                // Ensure header remains visible
                if (header) {
                    header.style.display = 'flex';
                    header.style.visibility = 'visible';
                    header.style.opacity = '1';
                }

                // Update icon back to fullscreen (expand)
                if (fullscreenBtn) {
                    fullscreenBtn.innerHTML = `
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path>
                        </svg>
                    `;
                    fullscreenBtn.setAttribute('aria-label', 'Fullscreen');
                }
            }
        }

        showWelcomeScreen() {
            const welcomeScreen = document.getElementById('chatbot-welcome');
            if (welcomeScreen) {
                welcomeScreen.style.display = 'flex';
            }
        }

        hideWelcomeScreen() {
            const welcomeScreen = document.getElementById('chatbot-welcome');
            if (welcomeScreen) {
                welcomeScreen.style.display = 'none';
            }
        }

        fillPromptFromCard(text, intent = null) {
            // Convert recommendation text to natural query
            let optimizedQuery = this.normalizeRecommendationToQuery(text);

            // Map card prompts to optimized queries that trigger specific intents
            const queryMap = {
                "Check availability & book a cottage": "I want to check availability and book a cottage for my dates",
                "View images of the cottages": "Show me images and photos of the cottages",
                "Prices & cottage options": "What are the prices and cottage options? Compare weekday and weekend rates",
                "Location & nearby attractions": "Tell me about the location and nearby attractions near Swiss Cottages Bhurban"
            };

            // Use queryMap if available, otherwise use normalized query
            optimizedQuery = queryMap[text] || optimizedQuery;

            const input = document.getElementById('chatbot-input');
            if (input) {
                input.value = optimizedQuery;
                // Store intent in input data attribute for backend detection
                if (intent) {
                    input.setAttribute('data-intent', intent);
                }
                this.updateSendButton();
                input.focus();
                // Auto-resize textarea
                input.style.height = 'auto';
                input.style.height = Math.min(input.scrollHeight, 200) + 'px';
            }
        }

        normalizeRecommendationToQuery(recommendationText) {
            /**
             * Convert recommendation text into a natural query.
             * Examples:
             * - "Would you like to know more about amenities?" → "tell me about amenities"
             * - "Show me pictures of Cottage 9" → "show me pictures of cottage 9"
             * - "What's the pricing per night?" → "what's the pricing per night"
             */
            let query = recommendationText.trim();

            // Remove common recommendation prefixes
            const prefixes = [
                /^would you like to know more about/i,
                /^would you like to/i,
                /^are you looking for/i,
                /^are you interested in/i,
                /^do you want to know/i,
                /^want to know/i,
                /^interested in/i
            ];

            for (const prefix of prefixes) {
                if (prefix.test(query)) {
                    // Extract the topic after the prefix
                    query = query.replace(prefix, '').trim();
                    // Remove trailing question marks and periods
                    query = query.replace(/[?.]$/, '').trim();

                    // Convert to natural query format
                    if (query.toLowerCase().startsWith('the ')) {
                        query = query.substring(4);
                    }
                    if (query.toLowerCase().startsWith('about ')) {
                        query = query.substring(6);
                    }

                    // Add "tell me about" or "what" prefix if it's a topic
                    const topicKeywords = ['amenities', 'facilities', 'services', 'options', 'attractions', 'safety', 'kitchen', 'pricing', 'prices'];
                    const isTopic = topicKeywords.some(keyword => query.toLowerCase().includes(keyword));

                    if (isTopic && !query.toLowerCase().startsWith('tell me') && !query.toLowerCase().startsWith('what') && !query.toLowerCase().startsWith('show me')) {
                        query = `tell me about ${query}`;
                    }
                    break;
                }
            }

            // Handle questions that start with "What's" or "What are"
            if (/^what'?s?\s+(the\s+)?/i.test(query)) {
                // Keep as is - it's already a question
                return query;
            }

            // Handle "Show me" - keep as is
            if (/^show me/i.test(query)) {
                return query;
            }

            // Handle statements that should become questions
            // CRITICAL: Don't add "tell me about" to queries that start with "I want" or "I need"
            if (!query.endsWith('?') && !/^(tell me|what|show me|where|how|is|are|do|can|i want|i need)/i.test(query)) {
                // If it's a statement, convert to question
                if (query.toLowerCase().includes('pricing') || query.toLowerCase().includes('price')) {
                    query = `what's the ${query}`;
                } else if (query.toLowerCase().includes('available') || query.toLowerCase().includes('availability')) {
                    query = `tell me about ${query}`;
                } else {
                    query = `tell me about ${query}`;
                }
            }

            // Clean up: remove "such as" clauses and extra details
            query = query.replace(/\s*,?\s*such as[^?]*/gi, '');
            query = query.replace(/\s*,?\s*like[^?]*/gi, '');
            query = query.replace(/\s*,?\s*for example[^?]*/gi, '');

            // Remove mentions of things not in FAQ (spa, gym, pool, etc.)
            const unavailableTerms = [
                /\s*(?:or|and)\s+spa\s+facilities?/gi,
                /spa\s+facilities?/gi,
                /\s*(?:or|and)\s+dining\s+options?/gi,  // "dining options" is vague - use "chef services" or "kitchen" instead
                /\s*(?:or|and)\s+services?/gi  // Too vague
            ];

            for (const pattern of unavailableTerms) {
                query = query.replace(pattern, '');
            }

            // If query mentions "amenities and services" or similar, simplify to just "amenities" or "facilities"
            query = query.replace(/amenities\s+and\s+services/gi, 'amenities');
            query = query.replace(/services\s+and\s+amenities/gi, 'amenities');
            query = query.replace(/\s+and\s+services/gi, '');

            // Clean up multiple spaces
            query = query.replace(/\s+/g, ' ').trim();

            // Final cleanup
            query = query.trim();
            if (!query.endsWith('?') && !query.endsWith('.')) {
                query = query + '?';
            }

            return query;
        }

        async restartConversation() {
            // Clear backend session
            await this.clearBackendSession(this.sessionId);

            // Generate new session ID
            this.sessionId = this.getOrCreateSessionId();

            // Clear frontend messages
            this.messages = [];
            const messagesContainer = document.getElementById('chatbot-messages');
            if (messagesContainer) {
                // Remove only message elements, preserve welcome screen
                const messageElements = messagesContainer.querySelectorAll('.chatbot-message, .chatbot-loading');
                messageElements.forEach(el => el.remove());
            }

            // Clear input
            const input = document.getElementById('chatbot-input');
            if (input) {
                input.value = '';
                input.style.height = 'auto';
                this.updateSendButton();
            }

            // Show welcome screen again
            this.showWelcomeScreen();
        }

        initUI() {
            // Create widget container
            const widget = document.createElement('div');
            widget.id = 'chatbot-widget';
            widget.className = `chatbot-widget chatbot-${this.position}`;
            widget.innerHTML = `
                <button id="chatbot-toggle" class="chatbot-toggle" aria-label="Open chat">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                    </svg>
                </button>
                <div id="chatbot-window" class="chatbot-window" style="display: none;">
                    <div class="chatbot-header">
                        <div class="chatbot-header-left">
                            <div class="chatbot-logo">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                    <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polyline>
                                </svg>
                            </div>
                            <h3 class="chatbot-header-title">Swiss AI Assistant</h3>
                        </div>
                        <div class="chatbot-header-actions">
                            <button id="chatbot-fullscreen" class="chatbot-icon-btn chatbot-fullscreen-btn" aria-label="Fullscreen">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path>
                                </svg>
                            </button>
                            <button id="chatbot-menu" class="chatbot-icon-btn chatbot-menu-btn" aria-label="More options">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <circle cx="12" cy="12" r="1"></circle>
                                    <circle cx="12" cy="5" r="1"></circle>
                                    <circle cx="12" cy="19" r="1"></circle>
                                </svg>
                            </button>
                            <div id="chatbot-menu-dropdown" class="chatbot-menu-dropdown" style="display: none;">
                                <button id="chatbot-restart" class="chatbot-menu-item">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"></path>
                                        <path d="M21 3v5h-5"></path>
                                        <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"></path>
                                        <path d="M3 21v-5h5"></path>
                                    </svg>
                                    <span>Restart Conversation</span>
                                </button>
                            </div>
                            <button id="chatbot-close" class="chatbot-icon-btn chatbot-close-btn" aria-label="Close chat">×</button>
                        </div>
                    </div>
                    <div id="chatbot-messages" class="chatbot-messages">
                        <div id="chatbot-welcome" class="chatbot-welcome">
                            <div class="chatbot-welcome-content">
                                <div class="chatbot-welcome-icon">
                                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                        <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polyline>
                                    </svg>
                                </div>
                                <h2 class="chatbot-welcome-title">How can I help you today?</h2>
                                <p class="chatbot-welcome-description">I'm here to assist you with finding and booking the perfect cottage or room for your stay.</p>
                                <div class="chatbot-suggestion-cards">
                                    <div class="chatbot-suggestion-card" data-prompt="Check availability & book a cottage" data-intent="booking">
                                        <div class="chatbot-card-content">
                                            <div class="chatbot-card-title">Check availability & book a cottage</div>
                                            <div class="chatbot-card-subtitle">Select your dates and guests to see available cottages</div>
                                        </div>
                                    </div>
                                    <div class="chatbot-suggestion-card" data-prompt="View images of the cottages" data-intent="images">
                                        <div class="chatbot-card-content">
                                            <div class="chatbot-card-title">View images of the cottages</div>
                                            <div class="chatbot-card-subtitle">See real photos of bedrooms, lounges, views, and outdoor areas</div>
                                        </div>
                                    </div>
                                    <div class="chatbot-suggestion-card" data-prompt="Prices & cottage options" data-intent="pricing">
                                        <div class="chatbot-card-content">
                                            <div class="chatbot-card-title">Prices & cottage options</div>
                                            <div class="chatbot-card-subtitle">Compare weekday and weekend prices for each cottage</div>
                                        </div>
                                    </div>
                                    <div class="chatbot-suggestion-card" data-prompt="Location & nearby attractions" data-intent="location">
                                        <div class="chatbot-card-content">
                                            <div class="chatbot-card-title">Location & nearby attractions</div>
                                            <div class="chatbot-card-subtitle">Find us near PC Bhurban and explore nearby spots</div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="chatbot-input-container">
                        <div class="chatbot-input-wrapper">
                            <button id="chatbot-voice" class="chatbot-voice" aria-label="Voice input" title="Voice input">
                                <svg class="chatbot-voice-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
                                    <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
                                    <line x1="12" y1="19" x2="12" y2="23"></line>
                                    <line x1="8" y1="23" x2="16" y2="23"></line>
                                </svg>
                                <div class="chatbot-voice-waveform" style="display: none;">
                                    <span class="wave-bar"></span>
                                    <span class="wave-bar"></span>
                                    <span class="wave-bar"></span>
                                    <span class="wave-bar"></span>
                                    <span class="wave-bar"></span>
                                </div>
                                <svg class="chatbot-voice-checkmark" style="display: none;" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                                    <polyline points="20 6 9 17 4 12"></polyline>
                                </svg>
                            </button>
                            <textarea 
                                id="chatbot-input" 
                                class="chatbot-input" 
                                placeholder="Message Swiss AI Assistant..."
                                rows="1"
                                autocomplete="off"
                            ></textarea>
                            <button id="chatbot-send" class="chatbot-send" aria-label="Send message" disabled>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <line x1="22" y1="2" x2="11" y2="13"></line>
                                    <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                                </svg>
                            </button>
                        </div>
                        <div class="chatbot-disclaimer">
                            Swiss AI Assistant can make mistakes. Consider checking important information.
                        </div>
                    </div>
                </div>
            `;

            document.body.appendChild(widget);

            // Ensure window is hidden on mobile initially
            if (this.isMobileDevice()) {
                const chatWindow = document.getElementById('chatbot-window');
                if (chatWindow) {
                    chatWindow.style.display = 'none';
                    chatWindow.style.visibility = 'hidden';
                    chatWindow.style.opacity = '0';
                }
                // Ensure widget doesn't have chatbot-open class initially
                widget.classList.remove('chatbot-open');
            }

            // Show welcome screen initially (only when window is opened)
            // Don't show it on initial load
        }

        bindEvents() {
            const toggle = document.getElementById('chatbot-toggle');
            const close = document.getElementById('chatbot-close');
            const send = document.getElementById('chatbot-send');
            const input = document.getElementById('chatbot-input');
            const voiceBtn = document.getElementById('chatbot-voice');
            const menuBtn = document.getElementById('chatbot-menu');
            const menuDropdown = document.getElementById('chatbot-menu-dropdown');
            const restartBtn = document.getElementById('chatbot-restart');
            const fullscreenBtn = document.getElementById('chatbot-fullscreen');

            toggle.addEventListener('click', () => this.toggleChat());
            close.addEventListener('click', () => this.toggleChat());
            send.addEventListener('click', () => this.sendMessage());

            // Voice button
            if (voiceBtn) {
                voiceBtn.addEventListener('click', () => this.toggleVoiceRecording());
            }
            // Add touch event for mobile devices
            send.addEventListener('touchend', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!send.disabled) {
                    this.sendMessage();
                }
            }, { passive: false });

            // Suggestion card clicks
            const suggestionCards = document.querySelectorAll('.chatbot-suggestion-card');
            suggestionCards.forEach(card => {
                card.addEventListener('click', () => {
                    const prompt = card.getAttribute('data-prompt');
                    const intent = card.getAttribute('data-intent');
                    if (prompt) {
                        this.fillPromptFromCard(prompt, intent);
                        // Auto-send the message from card
                        setTimeout(() => {
                            this.sendMessage();
                        }, 100);
                    }
                });
            });

            // Textarea auto-resize and send button update
            if (input) {
                input.addEventListener('input', () => {
                    // Auto-resize
                    input.style.height = 'auto';
                    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
                    // Update send button
                    this.updateSendButton();
                });

                // Send on Enter, new line on Shift+Enter
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (!send.disabled) {
                            this.sendMessage();
                        }
                    }
                });
            }

            // Initial send button state
            this.updateSendButton();

            // Fullscreen toggle
            if (fullscreenBtn) {
                fullscreenBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.toggleFullscreen();
                });
            }

            // Close fullscreen when clicking backdrop (using mousedown to catch ::before pseudo-element)
            const widget = document.getElementById('chatbot-widget');
            const chatWindow = document.getElementById('chatbot-window');
            if (widget && chatWindow) {
                // Use capture phase to catch backdrop clicks
                widget.addEventListener('click', (e) => {
                    if (this.isFullscreen && !this.isMobileDevice()) {
                        // Check if click is outside the window
                        const rect = chatWindow.getBoundingClientRect();
                        const clickX = e.clientX;
                        const clickY = e.clientY;

                        if (clickX < rect.left || clickX > rect.right ||
                            clickY < rect.top || clickY > rect.bottom) {
                            // Clicked outside the window - close fullscreen
                            this.toggleFullscreen();
                        }
                    }
                }, true);
            }

            // Menu toggle
            if (menuBtn && menuDropdown) {
                menuBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const isVisible = menuDropdown.style.display === 'block';
                    menuDropdown.style.display = isVisible ? 'none' : 'block';
                });

                // Close menu when clicking outside
                document.addEventListener('click', (e) => {
                    if (menuBtn && menuDropdown &&
                        !menuBtn.contains(e.target) &&
                        !menuDropdown.contains(e.target)) {
                        menuDropdown.style.display = 'none';
                    }
                });

                // Restart conversation
                if (restartBtn) {
                    restartBtn.addEventListener('click', () => {
                        this.restartConversation();
                        menuDropdown.style.display = 'none';
                    });
                }
            }

        }

        updateSendButton() {
            const input = document.getElementById('chatbot-input');
            const sendBtn = document.getElementById('chatbot-send');

            if (input && sendBtn) {
                if (input.value.trim()) {
                    sendBtn.disabled = false;
                    sendBtn.classList.remove('disabled');
                } else {
                    sendBtn.disabled = true;
                    sendBtn.classList.add('disabled');
                }
            }
        }

        isMobileDevice() {
            return window.innerWidth <= 768 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        }

        toggleChat() {
            const chatWindow = document.getElementById('chatbot-window');
            const widget = document.getElementById('chatbot-widget');
            const toggleBtn = document.getElementById('chatbot-toggle');
            this.isOpen = !this.isOpen;

            if (this.isOpen) {
                // Open in fullscreen by default (on desktop only)
                if (!this.isMobileDevice()) {
                    chatWindow.style.display = 'flex';
                    // Set fullscreen state
                    this.isFullscreen = true;
                    chatWindow.classList.add('chatbot-fullscreen');
                    widget.classList.add('chatbot-fullscreen-active');
                    document.body.style.overflow = 'hidden';

                    // Update fullscreen button icon to minimize
                    const fullscreenBtn = document.getElementById('chatbot-fullscreen');
                    if (fullscreenBtn) {
                        fullscreenBtn.innerHTML = `
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"></path>
                            </svg>
                        `;
                        fullscreenBtn.setAttribute('aria-label', 'Minimize');
                    }

                    // Ensure all fullscreen elements are visible
                    const header = chatWindow.querySelector('.chatbot-header');
                    if (header) {
                        header.style.display = 'flex';
                        header.style.visibility = 'visible';
                        header.style.opacity = '1';
                    }
                } else {
                    // Mobile - fullscreen setup
                    // IMPORTANT: Add chatbot-open class FIRST to trigger CSS rules
                    widget.classList.add('chatbot-open');

                    // Add chatbot-open-mobile class to body to hide site content
                    document.body.classList.add('chatbot-open-mobile');
                    document.body.style.overflow = 'hidden';

                    // Ensure widget covers full screen
                    widget.style.position = 'fixed';
                    widget.style.top = '0';
                    widget.style.left = '0';
                    widget.style.right = '0';
                    widget.style.bottom = '0';
                    widget.style.width = '100vw';
                    widget.style.height = '100vh';
                    widget.style.margin = '0';
                    widget.style.padding = '0';
                    widget.style.zIndex = '99999999';
                    widget.style.backgroundColor = 'var(--chatbot-bg-color)';

                    // Ensure window is fullscreen - use flex display
                    chatWindow.style.display = 'flex';
                    chatWindow.style.visibility = 'visible';
                    chatWindow.style.opacity = '1';
                    chatWindow.style.position = 'fixed';
                    chatWindow.style.top = '0';
                    chatWindow.style.left = '0';
                    chatWindow.style.right = '0';
                    chatWindow.style.bottom = '0';
                    chatWindow.style.width = '100vw';
                    chatWindow.style.height = '100vh';
                    chatWindow.style.maxWidth = '100vw';
                    chatWindow.style.maxHeight = '100vh';
                    chatWindow.style.minWidth = '100vw';
                    chatWindow.style.minHeight = '100vh';
                    chatWindow.style.margin = '0';
                    chatWindow.style.padding = '0';
                    chatWindow.style.borderRadius = '0';
                    chatWindow.style.transform = 'none';
                    chatWindow.style.zIndex = '99999999';
                    chatWindow.classList.remove('chatbot-fullscreen'); // Remove desktop fullscreen class

                    // Show welcome screen when opening on mobile
                    this.showWelcomeScreen();

                    // Ensure header is visible
                    const header = chatWindow.querySelector('.chatbot-header');
                    if (header) {
                        header.style.display = 'flex';
                        header.style.visibility = 'visible';
                        header.style.opacity = '1';
                        header.style.width = '100%';
                        header.style.margin = '0';
                        header.style.padding = '12px 16px';
                        header.style.paddingTop = 'calc(12px + env(safe-area-inset-top))';
                        header.style.boxSizing = 'border-box';
                    }
                }

                // On mobile, ensure input and send button are visible and functional
                if (this.isMobileDevice()) {
                    const inputContainer = document.querySelector('.chatbot-input-container');
                    const inputWrapper = document.querySelector('.chatbot-input-wrapper');
                    const input = document.getElementById('chatbot-input');
                    const sendBtn = document.getElementById('chatbot-send');

                    if (inputContainer) {
                        inputContainer.style.display = 'flex';
                        inputContainer.style.flexDirection = 'column';
                        inputContainer.style.visibility = 'visible';
                        inputContainer.style.opacity = '1';
                        inputContainer.style.pointerEvents = 'auto';
                        inputContainer.style.width = '100%';
                        inputContainer.style.margin = '0';
                        inputContainer.style.padding = '16px';
                        inputContainer.style.paddingBottom = 'calc(16px + env(safe-area-inset-bottom))';
                        inputContainer.style.boxSizing = 'border-box';
                        inputContainer.style.flexShrink = '0';
                    }

                    if (inputWrapper) {
                        inputWrapper.style.display = 'flex';
                        inputWrapper.style.position = 'relative';
                        inputWrapper.style.alignItems = 'flex-end';
                        inputWrapper.style.width = '100%';
                        inputWrapper.style.maxWidth = '100%';
                    }

                    if (input) {
                        input.style.display = 'block';
                        input.style.visibility = 'visible';
                        input.style.opacity = '1';
                        input.style.pointerEvents = 'auto';
                        input.style.width = '100%';
                        // Small delay to ensure window is visible before focusing
                        setTimeout(() => {
                            input.focus();
                        }, 200);
                    }

                    if (sendBtn) {
                        sendBtn.style.display = 'flex';
                        sendBtn.style.visibility = 'visible';
                        sendBtn.style.opacity = '1';
                        sendBtn.style.pointerEvents = 'auto';
                        sendBtn.style.touchAction = 'manipulation';
                        // Ensure button is clickable
                        sendBtn.style.zIndex = '10';
                    }

                    // Ensure messages container is properly sized
                    const messagesContainer = document.getElementById('chatbot-messages');
                    if (messagesContainer) {
                        messagesContainer.style.flex = '1';
                        messagesContainer.style.minHeight = '0';
                        messagesContainer.style.width = '100%';
                        messagesContainer.style.boxSizing = 'border-box';
                    }
                } else {
                    // Desktop - focus input
                    setTimeout(() => {
                        const input = document.getElementById('chatbot-input');
                        if (input) {
                            input.focus();
                        }
                    }, 100);
                }

                // Clear backend session when opening chat to ensure fresh start
                this.clearBackendSession(this.sessionId);
            } else {
                chatWindow.style.display = 'none';
                widget.classList.remove('chatbot-open');

                // Reset fullscreen state when closing (desktop)
                if (!this.isMobileDevice()) {
                    chatWindow.classList.remove('chatbot-fullscreen');
                    widget.classList.remove('chatbot-fullscreen-active');
                    this.isFullscreen = false;
                    document.body.style.overflow = '';

                    // Reset fullscreen button icon
                    const fullscreenBtn = document.getElementById('chatbot-fullscreen');
                    if (fullscreenBtn) {
                        fullscreenBtn.innerHTML = `
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path>
                            </svg>
                        `;
                        fullscreenBtn.setAttribute('aria-label', 'Fullscreen');
                    }
                }

                // On mobile, remove fullscreen class when closing and restore site
                if (this.isMobileDevice()) {
                    chatWindow.classList.remove('chatbot-fullscreen');
                    this.isFullscreen = false;

                    // Hide window completely
                    chatWindow.style.display = 'none';
                    chatWindow.style.visibility = 'hidden';
                    chatWindow.style.opacity = '0';

                    // Reset widget styles
                    widget.style.position = '';
                    widget.style.top = '';
                    widget.style.left = '';
                    widget.style.right = '';
                    widget.style.bottom = '';
                    widget.style.width = '';
                    widget.style.height = '';
                    widget.style.margin = '';
                    widget.style.padding = '';
                    widget.style.backgroundColor = '';

                    // Reset window styles
                    chatWindow.style.position = '';
                    chatWindow.style.top = '';
                    chatWindow.style.left = '';
                    chatWindow.style.right = '';
                    chatWindow.style.bottom = '';
                    chatWindow.style.width = '';
                    chatWindow.style.height = '';
                    chatWindow.style.maxWidth = '';
                    chatWindow.style.maxHeight = '';
                    chatWindow.style.minWidth = '';
                    chatWindow.style.minHeight = '';
                    chatWindow.style.margin = '';
                    chatWindow.style.padding = '';
                    chatWindow.style.borderRadius = '';
                    chatWindow.style.transform = '';

                    // Show toggle button again
                    if (toggleBtn) {
                        toggleBtn.style.display = 'flex';
                    }

                    // Restore body scroll
                    document.body.classList.remove('chatbot-open-mobile');
                    document.body.style.overflow = '';
                    document.body.style.position = '';
                    document.body.style.width = '';
                    document.body.style.height = '';

                    // Show all site content again
                    const siteElements = document.querySelectorAll('body > *:not(#chatbot-widget)');
                    siteElements.forEach(el => {
                        if (el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && el.id !== 'chatbot-widget') {
                            el.style.display = '';
                            el.style.visibility = '';
                        }
                    });

                    // Show WordPress elements again
                    const wpElements = document.querySelectorAll('header, footer, nav, .site-header, .main-header, #masthead, .navbar, .navigation, #main, .site-content, .content-area, main');
                    wpElements.forEach(el => {
                        if (!el.closest('#chatbot-widget')) {
                            el.style.display = '';
                            el.style.visibility = '';
                        }
                    });

                    // Show WordPress admin bar again
                    const adminBar = document.getElementById('wpadminbar');
                    if (adminBar) {
                        adminBar.style.display = '';
                    }

                    // Restore scroll position
                    if (this.scrollY !== undefined) {
                        window.scrollTo(0, this.scrollY);
                    }
                }
            }
        }

        addMessage(role, content, sources = null, images = null) {
            // Hide welcome screen when first user message is added
            if (role === 'user' && this.messages.length === 0) {
                this.hideWelcomeScreen();
            }

            const messagesContainer = document.getElementById('chatbot-messages');
            const messageDiv = document.createElement('div');
            messageDiv.className = `chatbot-message chatbot-message-${role}`;

            let messageHTML = '';

            // Sources removed - not displaying retrieved sources anymore
            // if (sources && sources.length > 0) {
            //     messageHTML += '<div class="chatbot-sources"><strong>Retrieved sources:</strong><ol>';
            //     sources.forEach((source, index) => {
            //         const docName = source.document || 'Unknown source';
            //         const displayName = docName.split('/').pop().replace('.md', '') || docName;
            //         messageHTML += `<li>${displayName}`;
            //         if (source.score && source.score !== 'N/A') {
            //             messageHTML += ` <span class="chatbot-score">(score: ${source.score})</span>`;
            //         }
            //         messageHTML += `</li>`;
            //     });
            //     messageHTML += '</ol></div>';
            // }

            // Then add the answer content (like Streamlit)
            messageHTML += `<div class="chatbot-message-content">${this.formatMessage(content)}</div>`;

            // Add images if available - create horizontal gallery
            // Handle both array format (single cottage) and dict format (multiple cottages grouped)
            if (images) {
                // Check if images is a dictionary (grouped by cottage)
                if (images && typeof images === 'object' && !Array.isArray(images)) {
                    // Grouped by cottage - create separate gallery for each cottage
                    console.log('Creating grouped image galleries for cottages:', Object.keys(images));

                    // Sort cottage numbers to display in order (7, 9, 11)
                    const cottageNumbers = Object.keys(images).sort((a, b) => {
                        const numA = parseInt(a);
                        const numB = parseInt(b);
                        return numA - numB;
                    });

                    cottageNumbers.forEach((cottageNum) => {
                        const cottageImages = images[cottageNum];
                        if (cottageImages && Array.isArray(cottageImages) && cottageImages.length > 0) {
                            messageHTML += `<div class="chatbot-cottage-images-group">`;
                            messageHTML += `<h4 class="chatbot-cottage-title">Cottage ${cottageNum}</h4>`;
                            messageHTML += '<div class="chatbot-image-gallery">';

                            cottageImages.forEach((imgUrl, index) => {
                                if (!imgUrl) {
                                    console.warn(`Image URL at index ${index} is empty for Cottage ${cottageNum}`);
                                    return;
                                }

                                // Ensure URL is properly formatted
                                let fullUrl = imgUrl;

                                // If it's already a full URL, use it as is
                                if (imgUrl.startsWith('http://') || imgUrl.startsWith('https://')) {
                                    fullUrl = imgUrl;
                                }
                                // If it starts with /, it's a relative path from API base
                                else if (imgUrl.startsWith('/')) {
                                    const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl.slice(0, -1) : this.apiUrl;
                                    fullUrl = `${baseUrl}${imgUrl}`;
                                }
                                // Otherwise, treat as relative and add to API base
                                else {
                                    const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl : `${this.apiUrl}/`;
                                    fullUrl = `${baseUrl}${imgUrl}`;
                                }

                                messageHTML += `<div class="chatbot-image-wrapper">
                                    <div class="chatbot-image-loader">
                                        <div class="chatbot-spinner"></div>
                                    </div>
                                    <img src="${fullUrl}" alt="Cottage ${cottageNum} image ${index + 1}" class="chatbot-cottage-image" loading="eager" onerror="this.style.display='none';" onload="this.parentElement.querySelector('.chatbot-image-loader').style.display='none';" />
                                </div>`;
                            });

                            messageHTML += '</div>'; // chatbot-image-gallery
                            messageHTML += '</div>'; // chatbot-cottage-images-group
                        }
                    });
                } else if (Array.isArray(images) && images.length > 0) {
                    // Single array format (backward compatibility)
                    console.log('Creating image gallery with', images.length, 'images');
                    console.log('API URL:', this.apiUrl);

                    messageHTML += '<div class="chatbot-image-gallery">';
                    images.forEach((imgUrl, index) => {
                        if (!imgUrl) {
                            console.warn(`Image URL at index ${index} is empty`);
                            return;
                        }

                        // Ensure URL is properly formatted
                        let fullUrl = imgUrl;

                        // If it's already a full URL, use it as is
                        if (imgUrl.startsWith('http://') || imgUrl.startsWith('https://')) {
                            fullUrl = imgUrl;
                        }
                        // If it starts with /, it's a relative path from API base
                        else if (imgUrl.startsWith('/')) {
                            // Remove trailing slash from apiUrl if present, then add the image path
                            const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl.slice(0, -1) : this.apiUrl;
                            fullUrl = `${baseUrl}${imgUrl}`;
                        }
                        // Otherwise, treat as relative and add to API base
                        else {
                            const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl : `${this.apiUrl}/`;
                            fullUrl = `${baseUrl}${imgUrl}`;
                        }

                        console.log(`Image [${index}]: Original="${imgUrl}", Full="${fullUrl}"`);

                        messageHTML += `<div class="chatbot-image-wrapper">
                            <div class="chatbot-image-loader">
                                <div class="chatbot-spinner"></div>
                            </div>
                            <img src="${fullUrl}" alt="Cottage image ${index + 1}" class="chatbot-cottage-image" loading="eager" onerror="this.style.display='none';" onload="this.parentElement.querySelector('.chatbot-image-loader').style.display='none';" />
                        </div>`;
                    });
                    messageHTML += '</div>'; // chatbot-image-gallery
                }
            }

            messageDiv.innerHTML = messageHTML;
            messagesContainer.appendChild(messageDiv);
            messagesContainer.scrollTop = messagesContainer.scrollHeight;

            // Add click handlers to images for fullscreen viewing
            this.attachImageClickHandlers(messageDiv);

            // Enable touch scrolling for image galleries on all devices
            setTimeout(() => {
                const galleries = messageDiv.querySelectorAll('.chatbot-image-gallery');
                galleries.forEach(gallery => {
                    // Ensure touch scrolling works on mobile and desktop
                    gallery.style.webkitOverflowScrolling = 'touch';
                    gallery.style.touchAction = 'pan-x';
                    gallery.style.overscrollBehaviorX = 'contain';
                    gallery.style.overflowX = 'auto';
                    gallery.style.overflowY = 'hidden';

                    // Add touch event listeners for better mobile support
                    let touchStartX = 0;
                    let touchStartY = 0;
                    let isScrolling = false;

                    gallery.addEventListener('touchstart', (e) => {
                        touchStartX = e.touches[0].clientX;
                        touchStartY = e.touches[0].clientY;
                        isScrolling = false;
                    }, { passive: true });

                    gallery.addEventListener('touchmove', (e) => {
                        if (!touchStartX || !touchStartY) return;

                        const touchX = e.touches[0].clientX;
                        const touchY = e.touches[0].clientY;
                        const diffX = Math.abs(touchX - touchStartX);
                        const diffY = Math.abs(touchY - touchStartY);

                        // Determine if user is scrolling horizontally
                        if (diffX > diffY && diffX > 10) {
                            isScrolling = true;
                        }
                    }, { passive: true });

                    gallery.addEventListener('touchend', () => {
                        touchStartX = 0;
                        touchStartY = 0;
                        isScrolling = false;
                    }, { passive: true });
                });
            }, 100);

            this.messages.push({ role, content });
        }

        initImageSlider(sliderId) {
            const slider = document.getElementById(sliderId);
            if (!slider) return;

            const slides = slider.querySelectorAll('.chatbot-slide');
            const dots = slider.querySelectorAll('.chatbot-slider-dot');
            const prevBtn = slider.querySelector('.chatbot-slider-prev');
            const nextBtn = slider.querySelector('.chatbot-slider-next');

            if (slides.length === 0) return;

            let currentSlide = 0;

            const showSlide = (index) => {
                // Handle wrap-around
                if (index >= slides.length) {
                    currentSlide = 0;
                } else if (index < 0) {
                    currentSlide = slides.length - 1;
                } else {
                    currentSlide = index;
                }

                // Update slides
                slides.forEach((slide, i) => {
                    slide.classList.toggle('active', i === currentSlide);
                });

                // Update dots
                dots.forEach((dot, i) => {
                    dot.classList.toggle('active', i === currentSlide);
                });
            };

            // Previous button
            if (prevBtn) {
                prevBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    showSlide(currentSlide - 1);
                });
            }

            // Next button
            if (nextBtn) {
                nextBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    showSlide(currentSlide + 1);
                });
            }

            // Dot navigation
            dots.forEach((dot, index) => {
                dot.addEventListener('click', (e) => {
                    e.stopPropagation();
                    showSlide(index);
                });
            });

            // Keyboard navigation
            slider.setAttribute('tabindex', '0'); // Make slider focusable
            slider.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    showSlide(currentSlide - 1);
                } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    showSlide(currentSlide + 1);
                }
            });

            // Touch/swipe support for mobile
            let touchStartX = 0;
            let touchEndX = 0;

            slider.addEventListener('touchstart', (e) => {
                touchStartX = e.changedTouches[0].screenX;
            }, { passive: true });

            slider.addEventListener('touchend', (e) => {
                touchEndX = e.changedTouches[0].screenX;
                handleSwipe();
            }, { passive: true });

            const handleSwipe = () => {
                const swipeThreshold = 50; // Minimum swipe distance
                const diff = touchStartX - touchEndX;

                if (Math.abs(diff) > swipeThreshold) {
                    if (diff > 0) {
                        // Swipe left - next image
                        showSlide(currentSlide + 1);
                    } else {
                        // Swipe right - previous image
                        showSlide(currentSlide - 1);
                    }
                }
            };
        }

        formatMessage(text) {
            // Simple markdown-like formatting
            let formatted = text
                .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                .replace(/\*(.*?)\*/g, '<em>$1</em>')
                .replace(/\n/g, '<br>')
                .replace(/💡/g, '💡')
                .replace(/❌/g, '❌')
                .replace(/👋/g, '👋')
                .replace(/🏡/g, '🏡');

            // Format links with icons
            // Pattern: Location: [text](url) or Location: text (url)
            formatted = formatted.replace(/Location:\s*([^\n<]+?)\s*(?:\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\))/gi, (match, text, url1, text2, url2) => {
                const linkText = text2 || text.trim();
                const linkUrl = url2 || url1 || text.trim();
                return `<div class="chatbot-link-item">
                    <span class="chatbot-link-icon">📍</span>
                    <span class="chatbot-link-label">Location:</span>
                    <a href="${linkUrl}" target="_blank" rel="noopener noreferrer" class="chatbot-link">${linkText}</a>
                </div>`;
            });

            // Pattern: More Info: [text](url) or More Info: text (url) or View property details
            formatted = formatted.replace(/(?:More Info|View property details|View on|View|Details):\s*([^\n<]+?)\s*(?:\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\))/gi, (match, text, url1, text2, url2) => {
                const linkText = text2 || text.trim();
                const linkUrl = url2 || url1 || text.trim();
                return `<div class="chatbot-link-item">
                    <span class="chatbot-link-icon">🔗</span>
                    <span class="chatbot-link-label">More Info:</span>
                    <a href="${linkUrl}" target="_blank" rel="noopener noreferrer" class="chatbot-link">${linkText}</a>
                </div>`;
            });

            // Pattern: Any URL (http/https) not already in a link
            formatted = formatted.replace(/(?<!href=["'])(?<!<a[^>]*>)(https?:\/\/[^\s<>"']+)/gi, (match, url) => {
                // Check if it's already inside a link tag
                if (match.includes('<a') || match.includes('</a>')) {
                    return match;
                }
                return `<div class="chatbot-link-item">
                    <span class="chatbot-link-icon">🔗</span>
                    <a href="${url}" target="_blank" rel="noopener noreferrer" class="chatbot-link">${url}</a>
                </div>`;
            });

            return formatted;
        }

        renderFollowUpActions(messageDiv, followUpActions) {
            if (!followUpActions) return;

            // Create actions container
            const actionsContainer = document.createElement('div');
            actionsContainer.className = 'chatbot-follow-up-actions';

            // Skip quick action buttons in widget (removed per user request)
            // Quick action buttons are not shown in the widget

            // Add suggestion chips
            if (followUpActions.suggestions && followUpActions.suggestions.length > 0) {
                const suggestionsDiv = document.createElement('div');
                suggestionsDiv.className = 'chatbot-suggestions';

                followUpActions.suggestions.forEach(suggestion => {
                    const chip = document.createElement('button');
                    chip.className = 'chatbot-suggestion-chip';
                    chip.textContent = suggestion;
                    chip.setAttribute('type', 'button');

                    // Handle chip click
                    chip.addEventListener('click', () => {
                        this.fillPromptFromCard(suggestion);
                        setTimeout(() => {
                            this.sendMessage();
                        }, 100);
                    });

                    suggestionsDiv.appendChild(chip);
                });

                actionsContainer.appendChild(suggestionsDiv);
            }

            // Append to message div
            if (actionsContainer.children.length > 0) {
                messageDiv.appendChild(actionsContainer);
            }
        }

        handleQuickAction(action) {
            const actionMap = {
                'booking': 'I want to check availability and book a cottage',
                'contact': 'How can I contact the manager?',
                'pricing': 'What are the prices and cottage options?',
                'availability': 'Check availability for my dates',
                'images': 'Show me images of the cottages'
            };

            const query = actionMap[action.action] || action.text;
            this.fillPromptFromCard(query);
            setTimeout(() => {
                this.sendMessage();
            }, 100);
        }

        showLoading() {
            const messagesContainer = document.getElementById('chatbot-messages');
            const loadingDiv = document.createElement('div');
            loadingDiv.id = 'chatbot-loading';
            loadingDiv.className = 'chatbot-message chatbot-message-assistant chatbot-loading';
            // Show typing indicator instead of "Thinking..." text
            loadingDiv.innerHTML = '<div class="chatbot-message-content"><div class="chatbot-typing-indicator"><span class="typing-dots"><span></span><span></span><span></span></span></div></div>';
            messagesContainer.appendChild(loadingDiv);
            messagesContainer.scrollTop = messagesContainer.scrollHeight;
            this.isLoading = true;
        }

        hideLoading() {
            const loading = document.getElementById('chatbot-loading');
            if (loading) {
                loading.remove();
            }
            this.isLoading = false;
        }

        showVoiceStatus(message, type = 'info') {
            // Remove any existing voice status message
            const existingStatus = document.getElementById('chatbot-voice-status');
            if (existingStatus) {
                existingStatus.remove();
            }

            const messagesContainer = document.getElementById('chatbot-messages');
            const statusDiv = document.createElement('div');
            statusDiv.id = 'chatbot-voice-status';
            statusDiv.className = `chatbot-message chatbot-message-assistant chatbot-voice-status ${type}`;

            const icon = type === 'processing' ? '🎤' : type === 'detected' ? '✅' : type === 'received' ? '📥' : 'ℹ️';
            statusDiv.innerHTML = `<div class="chatbot-message-content"><span class="chatbot-voice-status-icon">${icon}</span> <span class="chatbot-voice-status-text">${message}</span></div>`;

            messagesContainer.appendChild(statusDiv);
            messagesContainer.scrollTop = messagesContainer.scrollHeight;
        }

        hideVoiceStatus() {
            const status = document.getElementById('chatbot-voice-status');
            if (status) {
                status.remove();
            }
        }

        showSearching(message = 'Searching...') {
            const messagesContainer = document.getElementById('chatbot-messages');
            let searchingDiv = document.getElementById('chatbot-searching');

            if (!searchingDiv) {
                searchingDiv = document.createElement('div');
                searchingDiv.id = 'chatbot-searching';
                searchingDiv.className = 'chatbot-message chatbot-message-assistant chatbot-searching';
                searchingDiv.innerHTML = `
                    <div class="chatbot-message-content">
                        <span class="chatbot-searching-text">${message}</span>
                        <span class="chatbot-searching-dots">
                            <span class="dot"></span>
                            <span class="dot"></span>
                            <span class="dot"></span>
                        </span>
                    </div>
                `;
                messagesContainer.appendChild(searchingDiv);
            } else {
                const textSpan = searchingDiv.querySelector('.chatbot-searching-text');
                if (textSpan) {
                    textSpan.textContent = message;
                }
                searchingDiv.style.display = 'flex';
            }

            messagesContainer.scrollTop = messagesContainer.scrollHeight;
        }

        hideSearching() {
            const searchingDiv = document.getElementById('chatbot-searching');
            if (searchingDiv) {
                searchingDiv.remove();
            }
        }

        attachImageClickHandlers(messageDiv) {
            if (!messageDiv) return;

            // Wait a bit for images to be in DOM
            setTimeout(() => {
                const images = messageDiv.querySelectorAll('.chatbot-cottage-image');
                if (images.length === 0) {
                    console.log('No images found in messageDiv');
                    return;
                }

                console.log(`Found ${images.length} images, attaching click handlers`);

                // Collect all images from the same message (for navigation)
                const imageArray = Array.from(images);

                imageArray.forEach((img, index) => {
                    img.style.cursor = 'pointer';

                    // Remove any existing click handlers by cloning
                    const newImg = img.cloneNode(true);
                    if (img.parentNode) {
                        img.parentNode.replaceChild(newImg, img);
                    }

                    newImg.style.cursor = 'pointer';
                    newImg.addEventListener('click', (e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        console.log('Image clicked:', newImg.src, 'Index:', index);

                        // Get all image sources from the array
                        const allImageSrcs = imageArray.map(i => {
                            const src = i.src || (typeof i === 'string' ? i : null);
                            return src;
                        }).filter(Boolean);

                        this.openImageFullscreen(newImg.src, allImageSrcs, index);
                    });
                });
            }, 100);
        }

        openImageFullscreen(imageSrc, imageArray, currentIndex) {
            console.log('Opening fullscreen:', imageSrc, 'Array length:', imageArray.length, 'Index:', currentIndex);

            // Get widget elements
            const chatWindow = document.getElementById('chatbot-window');
            const messagesContainer = document.getElementById('chatbot-messages');

            if (!chatWindow) {
                console.error('Chatbot window not found!');
                return;
            }

            // Extract src from image elements if they're DOM elements
            const imageSrcs = imageArray.map(img => {
                if (typeof img === 'string') return img;
                return img.src || img;
            });

            console.log('Image sources:', imageSrcs);

            // Get widget container
            const widget = document.getElementById('chatbot-widget');

            // Store original widget state
            const originalWindowStyle = {
                position: chatWindow.style.position || '',
                top: chatWindow.style.top || '',
                left: chatWindow.style.left || '',
                right: chatWindow.style.right || '',
                bottom: chatWindow.style.bottom || '',
                width: chatWindow.style.width || '',
                height: chatWindow.style.height || '',
                maxWidth: chatWindow.style.maxWidth || '',
                maxHeight: chatWindow.style.maxHeight || '',
                borderRadius: chatWindow.style.borderRadius || '',
                zIndex: chatWindow.style.zIndex || ''
            };

            // Store original widget class state
            const hadFullscreenClass = widget ? widget.classList.contains('chatbot-fullscreen-active') : false;

            // Ensure chat window has relative positioning for absolute overlay
            const originalChatWindowPosition = chatWindow.style.position || '';
            if (!originalChatWindowPosition || originalChatWindowPosition === 'static') {
                chatWindow.style.position = 'relative';
            }

            // Create fullscreen overlay (absolute within chat window, not viewport)
            const overlay = document.createElement('div');
            overlay.className = 'chatbot-image-fullscreen-overlay';
            overlay.innerHTML = `
                <div class="chatbot-image-fullscreen-container">
                    <button class="chatbot-image-fullscreen-close" aria-label="Close" title="Close (Esc)">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </button>
                    ${imageSrcs.length > 1 ? `
                        <button class="chatbot-image-fullscreen-prev" aria-label="Previous" title="Previous (←)">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="15 18 9 12 15 6"></polyline>
                            </svg>
                        </button>
                        <button class="chatbot-image-fullscreen-next" aria-label="Next" title="Next (→)">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="9 18 15 12 9 6"></polyline>
                            </svg>
                        </button>
                    ` : ''}
                    <div class="chatbot-image-fullscreen-content">
                        <img src="${imageSrc}" alt="Fullscreen image" class="chatbot-image-fullscreen-img" />
                        ${imageSrcs.length > 1 ? `
                            <div class="chatbot-image-fullscreen-counter">
                                ${currentIndex + 1} / ${imageSrcs.length}
                            </div>
                        ` : ''}
                    </div>
                </div>
            `;

            // Overlay styles (absolute within chat window, covers entire widget)
            overlay.style.cssText = `
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                width: 100% !important;
                height: 100% !important;
                background-color: rgba(0, 0, 0, 0.95) !important;
                z-index: 100000000 !important;
                display: flex !important;
                align-items: center !important;
                justify-content: center !important;
                opacity: 0 !important;
                transition: opacity 0.3s ease !important;
                cursor: pointer !important;
                visibility: visible !important;
            `;

            // Store original state for restoration
            overlay._originalWindowStyle = originalWindowStyle;
            overlay._originalChatWindowPosition = originalChatWindowPosition;
            overlay._chatWindow = chatWindow;
            overlay._messagesContainer = messagesContainer;
            overlay._hadFullscreenClass = hadFullscreenClass;
            overlay._widget = widget;

            // Append to chat window (absolute positioning relative to widget)
            chatWindow.appendChild(overlay);
            console.log('Overlay added to chat window');

            // Close button
            const closeBtn = overlay.querySelector('.chatbot-image-fullscreen-close');
            if (closeBtn) {
                closeBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    console.log('Close button clicked');
                    this.closeImageFullscreen(overlay);
                });
            } else {
                console.error('Close button not found!');
            }

            // Close on overlay click (but not on image or buttons)
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay || e.target.classList.contains('chatbot-image-fullscreen-container')) {
                    console.log('Overlay clicked, closing');
                    this.closeImageFullscreen(overlay);
                }
            });

            // Close on Escape key
            const escapeHandler = (e) => {
                if (e.key === 'Escape') {
                    console.log('Escape pressed, closing');
                    this.closeImageFullscreen(overlay);
                    document.removeEventListener('keydown', escapeHandler);
                }
            };
            document.addEventListener('keydown', escapeHandler);
            overlay._escapeHandler = escapeHandler;

            // Navigation (if multiple images)
            if (imageSrcs.length > 1) {
                let currentIdx = currentIndex;
                const fullscreenImg = overlay.querySelector('.chatbot-image-fullscreen-img');
                const counter = overlay.querySelector('.chatbot-image-fullscreen-counter');

                const updateImage = (newIndex) => {
                    currentIdx = newIndex;
                    if (currentIdx < 0) currentIdx = imageSrcs.length - 1;
                    if (currentIdx >= imageSrcs.length) currentIdx = 0;

                    if (fullscreenImg && imageSrcs[currentIdx]) {
                        fullscreenImg.src = imageSrcs[currentIdx];
                    }
                    if (counter) {
                        counter.textContent = `${currentIdx + 1} / ${imageSrcs.length}`;
                    }
                };

                const prevBtn = overlay.querySelector('.chatbot-image-fullscreen-prev');
                const nextBtn = overlay.querySelector('.chatbot-image-fullscreen-next');

                prevBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    updateImage(currentIdx - 1);
                });

                nextBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    updateImage(currentIdx + 1);
                });

                // Keyboard navigation
                const keyHandler = (e) => {
                    if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        updateImage(currentIdx - 1);
                    } else if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        updateImage(currentIdx + 1);
                    }
                };
                document.addEventListener('keydown', keyHandler);

                // Store handler for cleanup
                overlay._keyHandler = keyHandler;
            }

            // Fade in animation
            setTimeout(() => {
                overlay.classList.add('active');
                overlay.style.opacity = '1';
                console.log('Overlay should be visible now');
                console.log('Overlay element:', overlay);
                console.log('Overlay computed display:', window.getComputedStyle(overlay).display);
                console.log('Overlay computed z-index:', window.getComputedStyle(overlay).zIndex);
                console.log('Overlay computed opacity:', window.getComputedStyle(overlay).opacity);
                console.log('Overlay computed visibility:', window.getComputedStyle(overlay).visibility);
            }, 10);
        }

        closeImageFullscreen(overlay) {
            overlay.classList.remove('active');
            overlay.style.opacity = '0';

            setTimeout(() => {
                // Remove event listeners
                if (overlay._keyHandler) {
                    document.removeEventListener('keydown', overlay._keyHandler);
                }
                if (overlay._escapeHandler) {
                    document.removeEventListener('keydown', overlay._escapeHandler);
                }

                // Restore chat window position if we changed it
                if (overlay._chatWindow && overlay._originalChatWindowPosition !== undefined) {
                    const chatWindow = overlay._chatWindow;
                    if (overlay._originalChatWindowPosition === '' || overlay._originalChatWindowPosition === 'static') {
                        // Only restore if we actually changed it
                        chatWindow.style.position = overlay._originalChatWindowPosition || '';
                    }
                }

                // Restore chat scroll
                if (overlay._messagesContainer) {
                    overlay._messagesContainer.style.overflow = '';
                }

                // Remove overlay
                if (overlay && overlay.parentNode) {
                    overlay.remove();
                }

                console.log('Image fullscreen closed, widget state restored');
            }, 300);
        }

        createSourcesDiv(sources) {
            const sourcesDiv = document.createElement('div');
            sourcesDiv.className = 'chatbot-sources';
            let html = '<strong>Retrieved sources:</strong><ol>';
            sources.forEach((source) => {
                const docName = source.document || source.document || 'Unknown source';
                const displayName = docName.split('/').pop().replace('.md', '') || docName;
                html += `<li>${displayName}`;
                if (source.score && source.score !== 'N/A') {
                    html += ` <span class="chatbot-score">(score: ${source.score})</span>`;
                }
                html += `</li>`;
            });
            html += '</ol>';
            sourcesDiv.innerHTML = html;
            return sourcesDiv;
        }

        addImagesToMessage(messageDiv, images) {
            if (!images) return;

            // Handle grouped images (dict format) - multiple cottages
            if (images && typeof images === 'object' && !Array.isArray(images)) {
                // Grouped by cottage - create separate gallery for each cottage
                console.log('Adding grouped image galleries for cottages:', Object.keys(images));

                // Sort cottage numbers to display in order (7, 9, 11)
                const cottageNumbers = Object.keys(images).sort((a, b) => {
                    const numA = parseInt(a);
                    const numB = parseInt(b);
                    return numA - numB;
                });

                let groupedHTML = '';
                cottageNumbers.forEach((cottageNum) => {
                    const cottageImages = images[cottageNum];
                    if (cottageImages && Array.isArray(cottageImages) && cottageImages.length > 0) {
                        groupedHTML += `<div class="chatbot-cottage-images-group">`;
                        groupedHTML += `<h4 class="chatbot-cottage-title">Cottage ${cottageNum}</h4>`;
                        groupedHTML += '<div class="chatbot-image-gallery">';

                        cottageImages.forEach((imgUrl, index) => {
                            if (!imgUrl) {
                                console.warn(`Image URL at index ${index} is empty for Cottage ${cottageNum}`);
                                return;
                            }

                            // Ensure URL is properly formatted
                            let fullUrl = imgUrl;

                            // If it's already a full URL, use it as is
                            if (imgUrl.startsWith('http://') || imgUrl.startsWith('https://')) {
                                fullUrl = imgUrl;
                            }
                            // If it starts with /, it's a relative path from API base
                            else if (imgUrl.startsWith('/')) {
                                const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl.slice(0, -1) : this.apiUrl;
                                fullUrl = `${baseUrl}${imgUrl}`;
                            }
                            // Otherwise, treat as relative and add to API base
                            else {
                                const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl : `${this.apiUrl}/`;
                                fullUrl = `${baseUrl}${imgUrl}`;
                            }

                            groupedHTML += `<div class="chatbot-image-wrapper">
                                <div class="chatbot-image-loader">
                                    <div class="chatbot-spinner"></div>
                                </div>
                                <img src="${fullUrl}" alt="Cottage ${cottageNum} image ${index + 1}" class="chatbot-cottage-image" loading="eager" onerror="this.style.display='none';" onload="this.parentElement.querySelector('.chatbot-image-loader').style.display='none';" />
                            </div>`;
                        });

                        groupedHTML += '</div>'; // chatbot-image-gallery
                        groupedHTML += '</div>'; // chatbot-cottage-images-group
                    }
                });

                messageDiv.insertAdjacentHTML('beforeend', groupedHTML);

                // Add click handlers to images for fullscreen viewing
                setTimeout(() => this.attachImageClickHandlers(messageDiv), 0);
                return;
            }

            // Handle single array format (backward compatibility)
            if (!Array.isArray(images) || images.length === 0) return;

            let galleryHTML = '<div class="chatbot-image-gallery">';
            images.forEach((imgUrl, index) => {
                if (!imgUrl) return;

                let fullUrl = imgUrl;
                if (imgUrl.startsWith('http://') || imgUrl.startsWith('https://')) {
                    fullUrl = imgUrl;
                } else if (imgUrl.startsWith('/')) {
                    const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl.slice(0, -1) : this.apiUrl;
                    fullUrl = `${baseUrl}${imgUrl}`;
                } else {
                    const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl : `${this.apiUrl}/`;
                    fullUrl = `${baseUrl}${imgUrl}`;
                }

                galleryHTML += `<div class="chatbot-image-wrapper">
                    <div class="chatbot-image-loader">
                        <div class="chatbot-spinner"></div>
                    </div>
                    <img src="${fullUrl}" alt="Cottage image ${index + 1}" class="chatbot-cottage-image" loading="lazy" onerror="this.style.display='none';" onload="this.parentElement.querySelector('.chatbot-image-loader').style.display='none';" />
                </div>`;
            });
            galleryHTML += '</div>';

            messageDiv.insertAdjacentHTML('beforeend', galleryHTML);

            // Add click handlers to images for fullscreen viewing
            setTimeout(() => this.attachImageClickHandlers(messageDiv), 0);
        }

        toggleVoiceRecording() {
            if (this.isRecording) {
                this.stopVoiceRecording();
            } else {
                this.startVoiceRecording();
            }
        }

        updateVoiceButtonState() {
            const voiceBtn = document.getElementById('chatbot-voice');
            if (!voiceBtn) return;

            const icon = voiceBtn.querySelector('.chatbot-voice-icon');
            const waveform = voiceBtn.querySelector('.chatbot-voice-waveform');
            const checkmark = voiceBtn.querySelector('.chatbot-voice-checkmark');

            if (this.isRecording) {
                // Recording state - show waveform, hide icon and checkmark
                voiceBtn.classList.add('recording');
                voiceBtn.classList.remove('processing');
                if (icon) icon.style.display = 'none';
                if (waveform) waveform.style.display = 'flex';
                if (checkmark) checkmark.style.display = 'none';

                // Animate waveform based on audio levels
                this.animateWaveform();
            } else if (this.isPlayingTTS) {
                // During TTS - show waveform to indicate listening for interruptions
                voiceBtn.classList.add('recording');
                voiceBtn.classList.remove('processing');
                if (icon) icon.style.display = 'none';
                if (waveform) waveform.style.display = 'flex';
                if (checkmark) checkmark.style.display = 'none';

                // Animate waveform based on interruption monitoring audio levels
                this.animateWaveform();
            } else if (this.isProcessingAudio || this.isWaitingForResponse) {
                // Processing state - show checkmark, hide icon and waveform
                voiceBtn.classList.remove('recording');
                voiceBtn.classList.add('processing');
                if (icon) icon.style.display = 'none';
                if (waveform) waveform.style.display = 'none';
                if (checkmark) checkmark.style.display = 'block';
                this.stopWaveformAnimation();
            } else {
                // Idle state - show icon, hide waveform and checkmark
                voiceBtn.classList.remove('recording', 'processing');
                if (icon) icon.style.display = 'block';
                if (waveform) waveform.style.display = 'none';
                if (checkmark) checkmark.style.display = 'none';
                this.stopWaveformAnimation();
            }
        }

        animateWaveform() {
            if (!this.isRecording && !this.isPlayingTTS) {
                this.stopWaveformAnimation();
                return;
            }

            const voiceBtn = document.getElementById('chatbot-voice');
            if (!voiceBtn) return;

            const waveform = voiceBtn.querySelector('.chatbot-voice-waveform');
            if (!waveform) return;

            const bars = waveform.querySelectorAll('.wave-bar');
            if (bars.length === 0) return;

            // Get current audio level if analyser is available
            let audioLevel = 0.5; // Default level
            if (this.analyserNode) {
                const bufferLength = this.analyserNode.frequencyBinCount;
                const dataArray = new Uint8Array(bufferLength);
                this.analyserNode.getByteFrequencyData(dataArray);

                // Calculate average level
                let sum = 0;
                for (let i = 0; i < dataArray.length; i++) {
                    sum += dataArray[i];
                }
                audioLevel = sum / (dataArray.length * 255); // Normalize to 0-1
            }

            // Animate each bar with slight delay for wave effect
            bars.forEach((bar, index) => {
                const delay = index * 0.1;
                const baseHeight = 0.3 + (audioLevel * 0.7); // 30% to 100% height
                const variation = 0.2 * Math.sin(Date.now() / 200 + delay);
                const height = Math.max(0.2, Math.min(1.0, baseHeight + variation));

                bar.style.height = `${height * 100}%`;
                bar.style.transition = 'height 0.1s ease-out';
            });

            // Continue animation
            if (this.isRecording || this.isPlayingTTS) {
                this.waveformAnimationId = requestAnimationFrame(() => this.animateWaveform());
            }
        }

        stopWaveformAnimation() {
            if (this.waveformAnimationId) {
                cancelAnimationFrame(this.waveformAnimationId);
                this.waveformAnimationId = null;
            }

            // Reset waveform bars to default
            const voiceBtn = document.getElementById('chatbot-voice');
            if (voiceBtn) {
                const waveform = voiceBtn.querySelector('.chatbot-voice-waveform');
                if (waveform) {
                    const bars = waveform.querySelectorAll('.wave-bar');
                    bars.forEach(bar => {
                        bar.style.height = '30%';
                    });
                }
            }
        }

        async connectVoiceWebSocket() {
            if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN) {
                return;
            }

            return new Promise((resolve, reject) => {
                const wsUrl = this.voiceAgentUrl.replace('http://', 'ws://').replace('https://', 'wss://') + '/ws/voice';
                this.voiceWebSocket = new WebSocket(wsUrl);

                this.voiceWebSocket.onopen = () => {
                    console.log('✅ Voice agent WebSocket connected');
                    resolve();
                };

                this.voiceWebSocket.onmessage = async (event) => {
                    if (event.data instanceof Blob) {
                        const audioUrl = URL.createObjectURL(event.data);
                        await this.playVoiceAudio(audioUrl);
                    } else {
                        try {
                            const data = JSON.parse(event.data);
                            await this.handleVoiceWebSocketMessage(data);
                        } catch (e) {
                            console.error('Error parsing WebSocket message:', e);
                        }
                    }
                };

                this.voiceWebSocket.onerror = (error) => {
                    console.error('WebSocket error:', error);
                    reject(error);
                };

                this.voiceWebSocket.onclose = (event) => {
                    console.log('WebSocket closed', event.code, event.reason);
                    this.voiceWebSocket = null;
                };
            });
        }

        async handleVoiceWebSocketMessage(data) {
            if (data.type === 'connected') {
                console.log('Connected to voice agent');
            } else if (data.type === 'status') {
                console.log('Voice agent status:', data.message);
                // Show status message in UI (only if it's a meaningful status)
                if (data.message && !data.message.toLowerCase().includes('ready')) {
                    this.showVoiceStatus(data.message, 'info');
                }
            } else if (data.type === 'ready') {
                this.voiceWebSocket.send(JSON.stringify({
                    type: 'init',
                    session_id: this.sessionId
                }));
            } else if (data.type === 'answer') {
                console.log('✅ Received answer from voice agent');

                // Stop interruption monitoring (no longer waiting)
                if (this.interruptionMonitorId) {
                    cancelAnimationFrame(this.interruptionMonitorId);
                    this.interruptionMonitorId = null;
                }

                this.isWaitingForResponse = false;
                this.isProcessingAudio = false;
                // Hide checkmark, return to idle
                this.updateVoiceButtonState();

                // Show "Received answer" status
                this.showVoiceStatus('Received answer from voice agent', 'received');

                // Hide status after a short delay (before showing the actual answer)
                setTimeout(() => {
                    this.hideVoiceStatus();
                }, 1500);

                if (data.question) {
                    this.addMessage('user', data.question);
                }
                if (data.text) {
                    this.addMessage('assistant', data.text, data.sources || [], data.cottage_images || {}, data.follow_up_actions);
                }

                if (data.audio) {
                    const audioBytes = Uint8Array.from(atob(data.audio), c => c.charCodeAt(0));
                    const audioBlob = new Blob([audioBytes], { type: 'audio/wav' });
                    const audioUrl = URL.createObjectURL(audioBlob);
                    // Play TTS audio - after it ends, it will automatically start listening again
                    await this.playVoiceAudio(audioUrl);
                } else {
                    // No audio, but still start listening for next input (conversational agent)
                    setTimeout(() => {
                        if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN && !this.isRecording && !this.isPlayingTTS) {
                            console.log('🎤 No TTS audio, automatically starting to listen for user input...');
                            this.voiceDetected = false;
                            this.audioBuffer = [];
                            this.speechHistory = [];
                            this.startVoiceRecording();
                        }
                    }, 500);
                }
            } else if (data.type === 'error') {
                // Stop interruption monitoring on error
                if (this.interruptionMonitorId) {
                    cancelAnimationFrame(this.interruptionMonitorId);
                    this.interruptionMonitorId = null;
                }

                // Hide checkmark on error
                this.isWaitingForResponse = false;
                this.isProcessingAudio = false;
                this.updateVoiceButtonState();
                console.error('Voice agent error:', data.message);
                this.showVoiceStatus(`Error: ${data.message}`, 'error');
                setTimeout(() => {
                    this.hideVoiceStatus();
                }, 3000);

                // After error, still start listening again (conversational agent)
                setTimeout(() => {
                    if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN && !this.isRecording && !this.isPlayingTTS) {
                        console.log('🎤 Error occurred, automatically restarting to listen for user input...');
                        this.voiceDetected = false;
                        this.audioBuffer = [];
                        this.speechHistory = [];
                        this.startVoiceRecording();
                    }
                }, 2000);
            }
        }

        async startVoiceRecording() {
            if (this.isRecording) {
                return;
            }

            console.log('🎤 Starting voice recording...');
            try {
                await this.connectVoiceWebSocket();

                if (!this.audioStream) {
                    this.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
                }

                this.isRecording = true;
                this.voiceDetected = false;
                this.audioBuffer = [];
                this.speechHistory = [];
                this.updateVoiceButtonState();

                if (!this.audioContext) {
                    this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
                }

                if (this.audioContext.state === 'suspended') {
                    await this.audioContext.resume();
                }

                this.audioSource = this.audioContext.createMediaStreamSource(this.audioStream);
                this.analyserNode = this.audioContext.createAnalyser();
                this.analyserNode.fftSize = 4096;
                this.analyserNode.smoothingTimeConstant = 0.8;

                this.audioSource.connect(this.analyserNode);

                const bufferLength = this.analyserNode.fftSize;
                const dataArray = new Float32Array(bufferLength);
                let lastCollectionTime = 0;
                const COLLECTION_INTERVAL = 100;

                const processAudio = () => {
                    if (!this.isRecording) {
                        this.animationFrameId = null;
                        return;
                    }

                    const now = Date.now();
                    const timeSinceLastCollection = now - lastCollectionTime;

                    let inputData;
                    if (typeof this.analyserNode.getFloatTimeDomainData === 'function') {
                        this.analyserNode.getFloatTimeDomainData(dataArray);
                        inputData = new Float32Array(dataArray);
                    } else {
                        const byteArray = new Uint8Array(this.analyserNode.fftSize);
                        this.analyserNode.getByteTimeDomainData(byteArray);
                        inputData = new Float32Array(this.analyserNode.fftSize);
                        for (let i = 0; i < this.analyserNode.fftSize; i++) {
                            inputData[i] = (byteArray[i] - 128) / 128.0;
                        }
                    }

                    const rms = this.calculateRMS(inputData);

                    if (timeSinceLastCollection >= COLLECTION_INTERVAL && rms >= this.minRMSForRecording && rms > 0.02) {
                        const buffer = new Float32Array(inputData.length);
                        buffer.set(inputData);
                        this.audioBuffer.push(buffer);
                        lastCollectionTime = now;

                        this.speechHistory.push(true);
                        if (this.speechHistory.length > this.speechHistorySize) {
                            this.speechHistory.shift();
                        }
                    }

                    if (rms >= this.minRMSForRecording) {
                        if (!this.voiceDetected) {
                            console.log('✅ Voice detected, RMS:', rms.toFixed(4));
                            // Show waiting for response status when voice is detected
                            this.showVoiceStatus('Waiting for response...', 'processing');
                        }
                        this.voiceDetected = true;

                        if (this.silenceTimer) {
                            clearTimeout(this.silenceTimer);
                            this.silenceTimer = null;
                        }
                    } else if (this.voiceDetected && rms < 0.02) {
                        // Only start silence timer if we have enough audio collected
                        // Require at least 1 second of audio (10 buffers at 100ms each)
                        if (!this.silenceTimer && !this.isProcessingAudio && !this.isPlayingTTS && this.audioBuffer.length >= 10) {
                            this.startSilenceTimer();
                        }
                    }

                    this.animationFrameId = requestAnimationFrame(processAudio);
                };

                this.animationFrameId = requestAnimationFrame(processAudio);

                // Don't start silence timer immediately - wait for voice to be detected first
                // The silence timer will start automatically when voice is detected and then stops

            } catch (error) {
                console.error('Error starting voice recording:', error);
                this.isRecording = false;
                this.updateVoiceButtonState();
                // Show error in UI
                this.showVoiceStatus(`Error: ${error.message}`, 'error');
                setTimeout(() => {
                    this.hideVoiceStatus();
                }, 3000);
            }
        }

        stopVoiceRecording(skipButtonUpdate = false, keepStreamActive = false) {
            console.log('🛑 Stopping voice recording...');

            if (this.silenceTimer) {
                clearTimeout(this.silenceTimer);
                this.silenceTimer = null;
            }

            if (this.animationFrameId !== null) {
                cancelAnimationFrame(this.animationFrameId);
                this.animationFrameId = null;
            }

            // Stop waveform animation
            this.stopWaveformAnimation();

            // Don't disconnect audio stream/analyser if we need to keep it active
            // (for interruption monitoring or if explicitly requested)
            const shouldKeepStream = keepStreamActive || this.isPlayingTTS || this.isWaitingForResponse;

            if (!shouldKeepStream) {
                if (this.analyserNode) {
                    this.analyserNode.disconnect();
                    this.analyserNode = null;
                }

                if (this.audioSource) {
                    this.audioSource.disconnect();
                    this.audioSource = null;
                }

                if (this.audioStream) {
                    this.audioStream.getTracks().forEach(track => track.stop());
                    this.audioStream = null;
                }
            } else {
                // Keep audio stream active for interruption monitoring
                console.log('Keeping audio stream active for interruption monitoring');
            }

            this.isRecording = false;
            // Don't clear audioBuffer if we're about to process it or keep listening
            if (!this.isProcessingAudio && !this.isWaitingForResponse && !keepStreamActive) {
                this.audioBuffer = [];
            }
            this.voiceDetected = false;

            // Only update button if not skipping (when processing, we'll update it after)
            if (!skipButtonUpdate) {
                this.updateVoiceButtonState();
            }
        }

        startSilenceTimer() {
            if (this.silenceTimer || this.isProcessingAudio || this.isPlayingTTS) {
                return;
            }

            this.silenceTimer = setTimeout(() => {
                if (this.audioBuffer.length > 0 && !this.isProcessingAudio && !this.isPlayingTTS) {
                    const totalSamples = this.audioBuffer.reduce((sum, buf) => sum + buf.length, 0);
                    const minSamples = this.audioContext ? (this.audioContext.sampleRate * 0.3) : 9600;

                    if (totalSamples >= minSamples && this.voiceDetected) {
                        this.processAudioChunks();
                    } else {
                        this.audioBuffer = [];
                        this.voiceDetected = false;
                    }
                }
            }, 800);
        }

        calculateRMS(buffer) {
            let sum = 0;
            for (let i = 0; i < buffer.length; i++) {
                sum += buffer[i] * buffer[i];
            }
            return Math.sqrt(sum / buffer.length);
        }

        async processAudioChunks() {
            if (this.isProcessingAudio || this.audioBuffer.length === 0) {
                return;
            }

            console.log('🎤 Processing audio chunks...', this.audioBuffer.length, 'buffers');

            // Stop recording first (hide waveform)
            this.isRecording = false;
            this.stopWaveformAnimation();

            // Set processing state
            this.isProcessingAudio = true;
            this.isWaitingForResponse = true;

            // Update button to show checkmark immediately (processing state)
            this.updateVoiceButtonState();

            try {
                const totalLength = this.audioBuffer.reduce((sum, buf) => sum + buf.length, 0);
                if (totalLength === 0) {
                    this.isProcessingAudio = false;
                    this.isWaitingForResponse = false;
                    return;
                }

                const combinedBuffer = new Float32Array(totalLength);
                let offset = 0;
                for (const buffer of this.audioBuffer) {
                    combinedBuffer.set(buffer, offset);
                    offset += buffer.length;
                }

                const sampleRate = this.audioContext.sampleRate;
                const duration = totalLength / sampleRate;

                // Require minimum 0.8 seconds of audio for reliable VAD detection
                // Also require that voice was actually detected
                if (duration < 0.8) {
                    console.log(`⚠️ Audio too short (${duration.toFixed(2)}s), need at least 0.8s. Resuming recording...`);
                    this.isProcessingAudio = false;
                    this.isWaitingForResponse = false;
                    // Resume recording
                    this.isRecording = true;
                    this.updateVoiceButtonState();
                    return;
                }

                // Require that voice was actually detected before processing
                if (!this.voiceDetected) {
                    console.log('⚠️ No voice detected in audio, resuming recording...');
                    this.isProcessingAudio = false;
                    this.isWaitingForResponse = false;
                    this.isRecording = true;
                    this.updateVoiceButtonState();
                    return;
                }

                const wavBuffer = this.float32ArrayToWav(combinedBuffer, sampleRate);
                const audioBlob = new Blob([wavBuffer], { type: 'audio/wav' });

                if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN) {
                    // Stop recording (hide waveform, but keep audio stream active for interruption monitoring)
                    this.isRecording = false;
                    this.stopVoiceRecording(true, true); // Skip button update, keep stream active

                    // Send audio to backend
                    this.voiceWebSocket.send(audioBlob);
                    console.log('✅ Audio sent to backend, showing checkmark and resuming listening');

                    // Update status to show we're waiting for response
                    this.showVoiceStatus('Waiting for response...', 'processing');

                    // Set processing state (checkmark will show)
                    this.isProcessingAudio = false; // Audio processing done, now waiting
                    this.isWaitingForResponse = true; // Keep this true to show checkmark
                    this.audioBuffer = [];
                    this.voiceDetected = false;

                    // Update button to show checkmark (processing/waiting state)
                    this.updateVoiceButtonState();

                    // Start listening again for interruptions (keep audio stream active)
                    this.startListeningForInterruption();
                } else {
                    this.hideVoiceStatus();
                    this.isProcessingAudio = false;
                    this.isWaitingForResponse = false;
                    this.audioBuffer = [];
                    this.updateVoiceButtonState();
                }
            } catch (error) {
                console.error('Error processing audio:', error);
                this.isProcessingAudio = false;
                this.isWaitingForResponse = false;
            }
        }

        float32ArrayToWav(buffer, sampleRate) {
            const length = buffer.length;
            const arrayBuffer = new ArrayBuffer(44 + length * 2);
            const view = new DataView(arrayBuffer);

            const writeString = (offset, string) => {
                for (let i = 0; i < string.length; i++) {
                    view.setUint8(offset + i, string.charCodeAt(i));
                }
            };

            writeString(0, 'RIFF');
            view.setUint32(4, 36 + length * 2, true);
            writeString(8, 'WAVE');
            writeString(12, 'fmt ');
            view.setUint32(16, 16, true);
            view.setUint16(20, 1, true);
            view.setUint16(22, 1, true);
            view.setUint32(24, sampleRate, true);
            view.setUint32(28, sampleRate * 2, true);
            view.setUint16(32, 2, true);
            view.setUint16(34, 16, true);
            writeString(36, 'data');
            view.setUint32(40, length * 2, true);

            let offset = 44;
            for (let i = 0; i < length; i++) {
                const s = Math.max(-1, Math.min(1, buffer[i]));
                view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
                offset += 2;
            }

            return arrayBuffer;
        }

        async playVoiceAudio(audioUrl) {
            return new Promise((resolve, reject) => {
                // Stop any currently playing TTS audio before starting new one
                if (this.currentAudio && !this.currentAudio.paused) {
                    console.log('🛑 Stopping previous TTS audio before playing new one');
                    this.currentAudio.pause();
                    this.currentAudio.currentTime = 0;
                    if (this.currentAudio.src && this.currentAudio.src.startsWith('blob:')) {
                        URL.revokeObjectURL(this.currentAudio.src);
                    }
                    this.currentAudio = null;
                }

                this.isPlayingTTS = true;
                this.ttsStartTime = Date.now();
                const audio = new Audio(audioUrl);
                this.currentAudio = audio;

                // Ensure audio stream is active for interruption monitoring
                if (!this.audioStream || !this.analyserNode) {
                    this.initializeAudioForInterruption();
                }

                // Update UI to show waveform during TTS (listening for interruptions)
                this.updateVoiceButtonState();

                // Start monitoring for interruptions
                this.startInterruptionMonitoring();

                audio.onended = () => {
                    this.stopInterruptionMonitoring();
                    URL.revokeObjectURL(audioUrl);
                    this.currentAudio = null;
                    this.isPlayingTTS = false;
                    this.isWaitingForResponse = false;
                    this.ttsStartTime = null;

                    // After TTS ends, automatically start listening for next user input
                    // This is a conversational agent - it should continuously listen
                    setTimeout(() => {
                        // Always start recording after TTS ends if WebSocket is open
                        if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN) {
                            console.log('🎤 TTS ended, automatically starting to listen for user input...');
                            // Reset voice detection state
                            this.voiceDetected = false;
                            this.audioBuffer = [];
                            this.speechHistory = [];
                            // Start recording - it will wait for actual voice before processing
                            this.startVoiceRecording();
                        } else {
                            console.log('⚠️ WebSocket not ready, cannot start listening');
                        }
                    }, 200); // Small delay to avoid processing TTS echo

                    resolve();
                };

                audio.onerror = (error) => {
                    this.stopInterruptionMonitoring();
                    console.error('Error playing audio:', error);
                    URL.revokeObjectURL(audioUrl);
                    this.currentAudio = null;
                    this.isPlayingTTS = false;
                    this.ttsStartTime = null;

                    // After error, still start listening again (conversational agent)
                    setTimeout(() => {
                        if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN && !this.isRecording) {
                            console.log('🎤 TTS error, automatically starting to listen for user input...');
                            this.voiceDetected = false;
                            this.audioBuffer = [];
                            this.speechHistory = [];
                            this.startVoiceRecording();
                        } else if (!this.isRecording) {
                            this.cleanupAudioStream();
                        }
                    }, 200);

                    reject(error);
                };

                audio.play().catch(error => {
                    this.stopInterruptionMonitoring();
                    console.error('Error starting audio playback:', error);
                    this.isPlayingTTS = false;
                    this.ttsStartTime = null;

                    // After error, still start listening again (conversational agent)
                    setTimeout(() => {
                        if (this.voiceWebSocket && this.voiceWebSocket.readyState === WebSocket.OPEN && !this.isRecording) {
                            console.log('🎤 TTS play error, automatically starting to listen for user input...');
                            this.voiceDetected = false;
                            this.audioBuffer = [];
                            this.speechHistory = [];
                            this.startVoiceRecording();
                        } else if (!this.isRecording) {
                            this.cleanupAudioStream();
                        }
                    }, 200);

                    reject(error);
                });
            });
        }

        cleanupAudioStream() {
            // Only cleanup if we're not recording and not playing TTS
            if (this.isRecording || this.isPlayingTTS || this.isWaitingForResponse) {
                return;
            }

            console.log('Cleaning up audio stream');

            if (this.analyserNode) {
                this.analyserNode.disconnect();
                this.analyserNode = null;
            }

            if (this.audioSource) {
                this.audioSource.disconnect();
                this.audioSource = null;
            }

            if (this.audioStream) {
                this.audioStream.getTracks().forEach(track => track.stop());
                this.audioStream = null;
            }
        }

        stopTTSPlayback() {
            if (this.currentAudio) {
                console.log('🛑 Stopping TTS playback due to interruption');
                this.currentAudio.pause();
                this.currentAudio.currentTime = 0;
                if (this.currentAudio.src && this.currentAudio.src.startsWith('blob:')) {
                    URL.revokeObjectURL(this.currentAudio.src);
                }
                this.currentAudio = null;
            }
            this.stopInterruptionMonitoring();
            this.isPlayingTTS = false;
            this.ttsStartTime = null;
            // Update UI - stop waveform animation
            this.updateVoiceButtonState();
        }

        startInterruptionMonitoring() {
            // Only monitor if we have an audio stream and analyser
            if (!this.audioStream || !this.analyserNode) {
                console.log('⚠️ Audio stream not available for interruption monitoring, initializing...');
                // Try to get audio stream if not already available
                this.initializeAudioForInterruption().then(() => {
                    // Restart monitoring after initialization
                    if (this.isPlayingTTS) {
                        this.startInterruptionMonitoring();
                    }
                });
                return;
            }

            // Verify audio stream is still active
            if (this.audioStream) {
                const tracks = this.audioStream.getAudioTracks();
                const activeTracks = tracks.filter(track => track.readyState === 'live');
                if (activeTracks.length === 0) {
                    console.log('⚠️ Audio stream tracks are not live, reinitializing...');
                    this.initializeAudioForInterruption().then(() => {
                        if (this.isPlayingTTS) {
                            this.startInterruptionMonitoring();
                        }
                    });
                    return;
                }
            }

            // Clear any existing monitoring
            this.stopInterruptionMonitoring();

            console.log('🎤 Starting interruption monitoring during TTS playback');

            // Use FFT for frequency analysis
            const fftSize = 2048;
            this.analyserNode.fftSize = fftSize;
            const bufferLength = this.analyserNode.frequencyBinCount;
            const dataArray = new Float32Array(bufferLength);
            const timeDataArray = new Float32Array(fftSize);

            // Initialize audio buffer for capturing interruption audio
            if (!this.audioBuffer) {
                this.audioBuffer = [];
            }
            const interruptionAudioBuffer = [];
            let lastCollectionTime = Date.now();
            const COLLECTION_INTERVAL = 100; // Collect audio every 100ms

            let interruptionStartTime = null;
            let lastSpeechFrameTime = null;

            const monitorInterruption = () => {
                if (!this.isPlayingTTS) {
                    console.log('🛑 Stopping interruption monitoring (TTS ended)');
                    this.interruptionMonitorId = null;
                    interruptionStartTime = null;
                    return;
                }

                // Verify analyser is still connected
                if (!this.analyserNode || !this.audioStream) {
                    console.log('⚠️ Analyser or audio stream lost during monitoring, reinitializing...');
                    this.initializeAudioForInterruption().then(() => {
                        if (this.isPlayingTTS) {
                            this.startInterruptionMonitoring();
                        }
                    });
                    return;
                }

                // Check if we're still in cooldown period
                const timeSinceTTSStart = Date.now() - this.ttsStartTime;
                if (timeSinceTTSStart < this.interruptionCooldown) {
                    this.interruptionMonitorId = requestAnimationFrame(monitorInterruption);
                    return;
                }

                // Get frequency data for speech detection
                this.analyserNode.getFloatFrequencyData(dataArray);

                // Get time domain data for RMS
                this.analyserNode.getFloatTimeDomainData(timeDataArray);
                const rms = this.calculateRMS(timeDataArray);

                // Collect audio data during monitoring to capture interruption speech
                const currentTime = Date.now();
                if (currentTime - lastCollectionTime >= COLLECTION_INTERVAL) {
                    const buffer = new Float32Array(timeDataArray.length);
                    buffer.set(timeDataArray);
                    interruptionAudioBuffer.push(buffer);
                    // Keep only last 3 seconds of audio (30 buffers at 100ms each)
                    if (interruptionAudioBuffer.length > 30) {
                        interruptionAudioBuffer.shift();
                    }
                    lastCollectionTime = currentTime;
                }

                // Calculate sample rate (usually 44100 or 48000)
                const sampleRate = this.audioContext.sampleRate;

                // Analyze frequency content for human speech (300-3400 Hz)
                const speechEnergy = this.calculateSpeechFrequencyEnergy(dataArray, sampleRate);
                const totalEnergy = this.calculateTotalEnergy(dataArray);
                const speechRatio = totalEnergy > 0 ? speechEnergy / totalEnergy : 0;

                // During TTS, use higher RMS threshold to filter out TTS echo
                // But be more lenient with speech characteristics to catch real user speech
                const ttsRMSThreshold = this.interruptionRMSThreshold; // Already set higher for TTS

                // Check if this looks like human speech
                // During TTS, we need to distinguish user speech from TTS echo
                const isSpeechLike = (
                    rms >= ttsRMSThreshold && // High RMS (filters TTS echo)
                    speechRatio >= this.speechFreqThreshold &&
                    this.hasSpeechCharacteristics(dataArray, sampleRate, rms, true) // Pass TTS context
                );

                // Track interruption history with speech detection
                this.interruptionHistory.push({
                    isSpeech: isSpeechLike,
                    rms: rms,
                    speechRatio: speechRatio,
                    timestamp: Date.now()
                });

                if (this.interruptionHistory.length > this.interruptionHistorySize) {
                    this.interruptionHistory.shift();
                }

                // Check for sustained speech pattern
                const now = Date.now();
                if (isSpeechLike) {
                    if (interruptionStartTime === null) {
                        interruptionStartTime = now;
                    }
                    lastSpeechFrameTime = now;
                } else {
                    // Reset if speech stops for too long
                    if (lastSpeechFrameTime && (now - lastSpeechFrameTime) > 200) {
                        interruptionStartTime = null;
                    }
                }

                // Require sustained speech for minimum duration
                const speechDuration = interruptionStartTime ? (now - interruptionStartTime) : 0;

                // Count speech frames in recent history
                const recentHistory = this.interruptionHistory.slice(-this.interruptionHistorySize);
                const speechFrames = recentHistory.filter(h => h.isSpeech).length;
                const speechRatioInHistory = speechFrames / recentHistory.length;

                // Trigger interruption only if:
                // 1. Current frame has speech-like characteristics
                // 2. Speech has been sustained for minimum duration
                // 3. High percentage of recent frames show speech
                // During TTS, be slightly more aggressive with detection
                const minDuration = this.isPlayingTTS ? Math.max(150, this.interruptionMinDuration * 0.7) : this.interruptionMinDuration;
                const minConfidence = this.isPlayingTTS ? Math.max(0.5, this.interruptionConfidenceThreshold * 0.85) : this.interruptionConfidenceThreshold;

                if (
                    isSpeechLike &&
                    speechDuration >= minDuration &&
                    speechRatioInHistory >= minConfidence &&
                    rms >= this.interruptionRMSThreshold
                ) {
                    console.log('🛑 User interruption detected during TTS!', {
                        rms: rms.toFixed(4),
                        speechRatio: speechRatio.toFixed(2),
                        speechRatioInHistory: speechRatioInHistory.toFixed(2),
                        duration: speechDuration + 'ms',
                        isPlayingTTS: this.isPlayingTTS,
                        bufferSize: interruptionAudioBuffer.length
                    });

                    // Transfer collected audio buffer to main audio buffer
                    this.audioBuffer = [...interruptionAudioBuffer];
                    console.log(`✅ Transferred ${this.audioBuffer.length} audio chunks from interruption monitoring`);

                    this.handleInterruption();
                    return;
                }

                this.interruptionMonitorId = requestAnimationFrame(monitorInterruption);
            };

            this.interruptionMonitorId = requestAnimationFrame(monitorInterruption);
        }

        calculateSpeechFrequencyEnergy(frequencyData, sampleRate) {
            // Calculate energy in human speech frequency range (300-3400 Hz)
            const nyquist = sampleRate / 2;
            const fftSize = frequencyData.length * 2;
            const freqResolution = nyquist / frequencyData.length;

            let speechEnergy = 0;
            const lowBin = Math.floor(this.speechFreqLow / freqResolution);
            const highBin = Math.floor(this.speechFreqHigh / freqResolution);

            for (let i = lowBin; i <= highBin && i < frequencyData.length; i++) {
                // Convert dB to linear scale for energy calculation
                const magnitude = Math.pow(10, frequencyData[i] / 20);
                speechEnergy += magnitude * magnitude;
            }

            return speechEnergy;
        }

        calculateTotalEnergy(frequencyData) {
            // Calculate total energy across all frequencies
            let totalEnergy = 0;
            for (let i = 0; i < frequencyData.length; i++) {
                const magnitude = Math.pow(10, frequencyData[i] / 20);
                totalEnergy += magnitude * magnitude;
            }
            return totalEnergy;
        }

        hasSpeechCharacteristics(frequencyData, sampleRate, rms, duringTTS = false) {
            // Additional checks to distinguish speech from noise
            const nyquist = sampleRate / 2;
            const freqResolution = nyquist / frequencyData.length;

            // Check for formant-like peaks (characteristic of speech)
            const speechBins = [];
            const lowBin = Math.floor(this.speechFreqLow / freqResolution);
            const highBin = Math.floor(this.speechFreqHigh / freqResolution);

            for (let i = lowBin; i <= highBin && i < frequencyData.length; i++) {
                speechBins.push(frequencyData[i]);
            }

            if (speechBins.length === 0) return false;

            // Check for variation in speech frequencies (speech has more variation than steady noise)
            const mean = speechBins.reduce((a, b) => a + b, 0) / speechBins.length;
            const variance = speechBins.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / speechBins.length;

            // During TTS, be more lenient with variance (user speech might be mixed with TTS)
            // Speech typically has more variance than steady noise (AC, traffic)
            // But less variance than clicks or sudden spikes
            const minVariance = duringTTS ? 30 : 50;
            const maxVariance = duringTTS ? 600 : 500;
            const hasGoodVariance = variance > minVariance && variance < maxVariance;

            // Check for peak concentration in speech range (speech has concentrated energy)
            const maxInSpeech = Math.max(...speechBins);
            const maxOverall = Math.max(...frequencyData);
            const peakConcentration = maxInSpeech / maxOverall;

            // During TTS, be slightly more lenient with concentration
            const minConcentration = duringTTS ? 0.4 : 0.5;
            const hasGoodConcentration = peakConcentration > minConcentration;

            // During TTS, allow higher RMS (user might be speaking loudly to interrupt)
            // But still reject extremely loud sounds (clicks, bangs)
            const maxRMS = duringTTS ? 0.7 : 0.5;
            const notTooLoud = rms < maxRMS;

            // During TTS, we already have a higher RMS threshold (0.12) which filters TTS echo
            // So we don't need an additional multiplier - just use the threshold directly
            // The higher threshold combined with speech characteristics should be enough

            return hasGoodVariance && hasGoodConcentration && notTooLoud;
        }

        stopInterruptionMonitoring() {
            if (this.interruptionMonitorId !== null) {
                cancelAnimationFrame(this.interruptionMonitorId);
                this.interruptionMonitorId = null;
            }
            this.interruptionHistory = [];
        }

        async initializeAudioForInterruption() {
            try {
                if (!this.audioStream) {
                    this.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
                }

                if (!this.audioContext) {
                    this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
                }

                if (this.audioContext.state === 'suspended') {
                    await this.audioContext.resume();
                }

                if (!this.audioSource) {
                    this.audioSource = this.audioContext.createMediaStreamSource(this.audioStream);
                }

                if (!this.analyserNode) {
                    this.analyserNode = this.audioContext.createAnalyser();
                    this.analyserNode.fftSize = 4096;
                    this.analyserNode.smoothingTimeConstant = 0.8;
                    this.audioSource.connect(this.analyserNode);
                }

                // Now start monitoring
                this.startInterruptionMonitoring();
            } catch (error) {
                console.error('Error initializing audio for interruption monitoring:', error);
            }
        }

        handleInterruption() {
            console.log('🛑 Handling user interruption - stopping TTS and starting recording');

            // Stop TTS playback immediately
            this.stopTTSPlayback();

            // Stop interruption monitoring (we're now recording)
            this.stopInterruptionMonitoring();

            // Clear interruption history
            this.interruptionHistory = [];

            // Audio buffer should already contain interruption audio from monitoring
            // Just mark that we've detected voice
            this.voiceDetected = true;

            // If audio buffer is empty, initialize it (shouldn't happen, but safety check)
            if (!this.audioBuffer || this.audioBuffer.length === 0) {
                this.audioBuffer = [];
                console.log('⚠️ Audio buffer was empty, starting fresh');
            } else {
                console.log(`✅ Using existing audio buffer with ${this.audioBuffer.length} chunks`);
            }

            // Start recording immediately to capture the user's speech
            if (!this.isRecording) {
                // Ensure we have audio stream (should already be active from monitoring)
                if (!this.audioStream || !this.analyserNode) {
                    console.log('⚠️ Audio stream not ready, initializing...');
                    this.initializeAudioForInterruption().then(() => {
                        // Reconfigure analyser for recording (not just monitoring)
                        if (this.analyserNode) {
                            this.analyserNode.fftSize = 4096;
                            this.analyserNode.smoothingTimeConstant = 0.8;
                        }
                        this.startVoiceRecording();
                    }).catch(error => {
                        console.error('Error initializing audio for interruption recording:', error);
                    });
                } else {
                    // Audio stream is ready, just reconfigure analyser for recording
                    if (!this.audioSource) {
                        this.audioSource = this.audioContext.createMediaStreamSource(this.audioStream);
                    }

                    // Reconfigure analyser for recording (don't disconnect, just update settings)
                    if (this.analyserNode) {
                        this.analyserNode.fftSize = 4096;
                        this.analyserNode.smoothingTimeConstant = 0.8;
                    }

                    // Start recording immediately
                    console.log('✅ Starting voice recording after interruption');
                    this.startVoiceRecording();
                }
            } else {
                // Already recording, just ensure we're capturing
                console.log('Already recording, continuing to capture interruption');
            }

            // Show status
            this.showVoiceStatus('Listening...', 'processing');
        }

        startListeningForInterruption() {
            // Start monitoring for user interruption while waiting for response
            if (!this.audioStream || !this.analyserNode) {
                console.log('Audio stream not available for interruption monitoring');
                return;
            }

            // Ensure analyser is connected
            if (!this.audioSource) {
                this.audioSource = this.audioContext.createMediaStreamSource(this.audioStream);
            }

            if (!this.analyserNode) {
                this.analyserNode = this.audioContext.createAnalyser();
                this.analyserNode.fftSize = 4096;
                this.analyserNode.smoothingTimeConstant = 0.8;
                this.audioSource.connect(this.analyserNode);
            }

            // Start monitoring for interruptions
            this.monitorForInterruptionWhileWaiting();
        }

        monitorForInterruptionWhileWaiting() {
            if (!this.isWaitingForResponse || this.isRecording) {
                return; // Stop monitoring if not waiting or already recording
            }

            const bufferLength = this.analyserNode.fftSize;
            const dataArray = new Float32Array(bufferLength);

            const checkInterruption = () => {
                if (!this.isWaitingForResponse || this.isRecording) {
                    if (this.interruptionMonitorId) {
                        cancelAnimationFrame(this.interruptionMonitorId);
                        this.interruptionMonitorId = null;
                    }
                    return;
                }

                // Get audio data
                let inputData;
                if (typeof this.analyserNode.getFloatTimeDomainData === 'function') {
                    this.analyserNode.getFloatTimeDomainData(dataArray);
                    inputData = new Float32Array(dataArray);
                } else {
                    const byteArray = new Uint8Array(this.analyserNode.fftSize);
                    this.analyserNode.getByteTimeDomainData(byteArray);
                    inputData = new Float32Array(this.analyserNode.fftSize);
                    for (let i = 0; i < this.analyserNode.fftSize; i++) {
                        inputData[i] = (byteArray[i] - 128) / 128.0;
                    }
                }

                const rms = this.calculateRMS(inputData);

                // Check for speech-like interruption
                if (rms >= this.minRMSForRecording && rms > 0.05) {
                    // Get frequency data for speech detection
                    const fftSize = 2048;
                    const freqBufferLength = this.analyserNode.frequencyBinCount;
                    const freqDataArray = new Float32Array(freqBufferLength);
                    this.analyserNode.getFloatFrequencyData(freqDataArray);

                    const sampleRate = this.audioContext.sampleRate;
                    const speechEnergy = this.calculateSpeechFrequencyEnergy(freqDataArray, sampleRate);
                    const totalEnergy = this.calculateTotalEnergy(freqDataArray);
                    const speechRatio = totalEnergy > 0 ? speechEnergy / totalEnergy : 0;

                    // Check if this looks like human speech
                    const isSpeechLike = (
                        rms >= this.minRMSForRecording &&
                        speechRatio >= this.speechFreqThreshold &&
                        this.hasSpeechCharacteristics(freqDataArray, sampleRate, rms)
                    );

                    if (isSpeechLike) {
                        console.log('🛑 User interruption detected while waiting for response!');
                        this.handleInterruptionWhileWaiting();
                        return;
                    }
                }

                // Continue monitoring
                this.interruptionMonitorId = requestAnimationFrame(checkInterruption);
            };

            this.interruptionMonitorId = requestAnimationFrame(checkInterruption);
        }

        handleInterruptionWhileWaiting() {
            console.log('🛑 Handling interruption while waiting for response');

            // Stop monitoring
            if (this.interruptionMonitorId) {
                cancelAnimationFrame(this.interruptionMonitorId);
                this.interruptionMonitorId = null;
            }

            // Cancel waiting state
            this.isWaitingForResponse = false;
            this.isProcessingAudio = false;

            // Hide checkmark, show waveform
            this.updateVoiceButtonState();

            // Start recording the interruption
            this.startVoiceRecording();

            // Show status
            this.showVoiceStatus('Listening...', 'processing');
        }

        async sendMessage(questionOverride = null) {
            const input = document.getElementById('chatbot-input');
            const question = questionOverride || input.value.trim();

            if (!question || this.isLoading) {
                return;
            }

            // Clear input and reset height
            input.value = '';
            input.style.height = 'auto';
            this.updateSendButton();

            // Add user message
            this.addMessage('user', question);

            // Create assistant message container for streaming
            const messagesContainer = document.getElementById('chatbot-messages');
            const messageDiv = document.createElement('div');
            messageDiv.className = 'chatbot-message chatbot-message-assistant chatbot-streaming';

            // Create content div
            const contentDiv = document.createElement('div');
            contentDiv.className = 'chatbot-message-content';
            messageDiv.appendChild(contentDiv);

            // Show typing indicator immediately (modern UX - just dots, no text)
            const typingIndicator = document.createElement('div');
            typingIndicator.className = 'chatbot-typing-indicator';
            typingIndicator.innerHTML = '<span class="typing-dots"><span></span><span></span><span></span></span>';
            messageDiv.appendChild(typingIndicator);

            messagesContainer.appendChild(messageDiv);
            let fullAnswer = '';
            let sources = null; // Keep for reference but don't display
            let images = null;
            let progressBar = null;
            let lastScrollTime = 0;

            try {
                // Use streaming endpoint
                const requestUrl = `${this.apiUrl}/api/chat/stream`;
                // Validate URL before making request
                if (!requestUrl || requestUrl === '/api/chat/stream' || requestUrl.startsWith('//')) {
                    console.error('Invalid API URL detected:', this.apiUrl, '-> Request URL:', requestUrl);
                    throw new Error('Invalid API URL configuration. Please check the chatbot widget configuration.');
                }
                console.log('Making request to:', requestUrl);
                const response = await fetch(requestUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        question: question,
                        session_id: this.sessionId,
                    }),
                });

                if (!response.ok) {
                    const errorText = await response.text();
                    let errorDetail = `HTTP error! status: ${response.status}`;
                    try {
                        const errorJson = JSON.parse(errorText);
                        if (errorJson.detail) {
                            errorDetail = errorJson.detail;
                        }
                    } catch (e) {
                        errorDetail = errorText || errorDetail;
                    }
                    throw new Error(errorDetail);
                }

                // Hide searching indicator
                this.hideSearching();

                // Read stream
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';

                streamLoop: while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop(); // Keep incomplete line in buffer

                    for (const line of lines) {
                        if (line.startsWith('data: ')) {
                            try {
                                const data = JSON.parse(line.slice(6));

                                if (data.type === 'searching') {
                                    // Update searching message
                                    this.showSearching(data.message || 'Searching...');
                                }
                                else if (data.type === 'hide_searching') {
                                    // Hide searching message (when fallback is shown)
                                    this.hideSearching();
                                }
                                else if (data.type === 'sources_found') {
                                    // Hide searching - sources are no longer displayed
                                    this.hideSearching();
                                    sources = data.sources; // Store for reference but don't display
                                    // Sources display removed - not showing retrieved sources anymore
                                }
                                else if (data.type === 'typing') {
                                    // Typing indicator already shown, just ensure content is ready
                                    contentDiv.style.display = 'block';
                                }
                                else if (data.type === 'token') {
                                    // Remove typing indicator when first token arrives
                                    const currentTypingIndicator = messageDiv.querySelector('.chatbot-typing-indicator');
                                    if (currentTypingIndicator) {
                                        currentTypingIndicator.remove();
                                    }

                                    // Show content div
                                    contentDiv.style.display = 'block';

                                    fullAnswer += data.chunk;
                                    contentDiv.innerHTML = this.formatMessage(fullAnswer) + '<span class="chatbot-cursor">▌</span>';

                                    // Smooth auto-scroll (throttled)
                                    const now = Date.now();
                                    if (now - lastScrollTime > 50) { // Scroll every 50ms max
                                        messagesContainer.scrollTop = messagesContainer.scrollHeight;
                                        lastScrollTime = now;
                                    }
                                }
                                else if (data.type === 'finish') {
                                    // This is handled by the 'done' event, but we can use this for logging
                                    console.log('OpenAI stream finished:', data.finish_reason);
                                }
                                else if (data.type === 'progress') {
                                    // Update progress bar
                                    if (!progressBar) {
                                        progressBar = document.createElement('div');
                                        progressBar.className = 'chatbot-progress-bar';
                                        progressBar.innerHTML = '<div class="chatbot-progress-fill"></div>';
                                        messageDiv.insertBefore(progressBar, contentDiv);
                                    }
                                    const progressFill = progressBar.querySelector('.chatbot-progress-fill');
                                    if (progressFill) {
                                        progressFill.style.width = `${data.progress}%`;
                                    }
                                }
                                else if (data.type === 'done') {
                                    // Remove typing indicator if still showing
                                    const currentTypingIndicator = messageDiv.querySelector('.chatbot-typing-indicator');
                                    if (currentTypingIndicator) {
                                        currentTypingIndicator.remove();
                                    }

                                    // Remove cursor
                                    const cursor = contentDiv.querySelector('.chatbot-cursor');
                                    if (cursor) {
                                        cursor.remove();
                                    }
                                    contentDiv.innerHTML = this.formatMessage(fullAnswer);

                                    // Hide progress bar
                                    if (progressBar) {
                                        progressBar.remove();
                                    }

                                    // Sources are no longer displayed - removed
                                    // if (data.sources && !sources) {
                                    //     sources = data.sources;
                                    //     if (sources && sources.length > 0) {
                                    //         sourcesDiv = this.createSourcesDiv(sources);
                                    //         messageDiv.insertBefore(sourcesDiv, contentDiv);
                                    //     }
                                    // }

                                    // Add images if available
                                    if (data.cottage_images) {
                                        images = data.cottage_images;
                                        this.addImagesToMessage(messageDiv, images);
                                    }

                                    // Add follow-up actions if available
                                    if (data.follow_up_actions) {
                                        this.renderFollowUpActions(messageDiv, data.follow_up_actions);
                                    }

                                    messageDiv.classList.remove('chatbot-streaming');
                                    this.messages.push({ role: 'assistant', content: fullAnswer });

                                    // Final scroll
                                    messagesContainer.scrollTop = messagesContainer.scrollHeight;

                                    // Break out of stream reading
                                    break streamLoop;
                                }
                                else if (data.type === 'error') {
                                    // Handle error without throwing to avoid breaking stream
                                    const errorMsg = data.message || 'An error occurred. Please try again.';
                                    this.hideSearching();

                                    // Remove any indicators
                                    const currentTypingIndicator = messageDiv.querySelector('.chatbot-typing-indicator');
                                    if (currentTypingIndicator) currentTypingIndicator.remove();
                                    if (progressBar) progressBar.remove();

                                    // Show error message
                                    contentDiv.style.display = 'block';
                                    contentDiv.innerHTML = this.formatMessage(errorMsg);
                                    messageDiv.classList.remove('chatbot-streaming');

                                    // Store question for retry
                                    this.lastQuestion = question;

                                    // Add retry button
                                    const retryBtn = document.createElement('button');
                                    retryBtn.className = 'chatbot-retry-btn';
                                    retryBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5"></path><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"></path><path d="M3 21v-5h5"></path></svg> Retry';
                                    retryBtn.onclick = () => {
                                        messageDiv.remove();
                                        this.sendMessage(question);
                                    };
                                    messageDiv.appendChild(retryBtn);

                                    // Break out of stream reading
                                    break streamLoop;
                                }
                            } catch (e) {
                                console.error('Error parsing SSE data:', e, line);
                            }
                        }
                    }
                }

            } catch (error) {
                console.error('Error sending message:', error);
                this.hideSearching();

                // Remove any indicators
                const currentTypingIndicator = messageDiv.querySelector('.chatbot-typing-indicator');
                if (currentTypingIndicator) currentTypingIndicator.remove();
                if (progressBar) progressBar.remove();

                // Show error with retry button
                const errorMsg = 'Sorry, I encountered an error. Please try again.';
                contentDiv.style.display = 'block';
                contentDiv.innerHTML = this.formatMessage(errorMsg);
                messageDiv.classList.remove('chatbot-streaming');

                // Store question for retry
                this.lastQuestion = question;

                // Add retry button
                const retryBtn = document.createElement('button');
                retryBtn.className = 'chatbot-retry-btn';
                retryBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5"></path><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"></path><path d="M3 21v-5h5"></path></svg> Retry';
                retryBtn.onclick = () => {
                    messageDiv.remove();
                    if (this.lastQuestion) {
                        const input = document.getElementById('chatbot-input');
                        input.value = this.lastQuestion;
                        this.updateSendButton();
                        this.sendMessage();
                    }
                };
                messageDiv.appendChild(retryBtn);
            }
        }
    }

    // Auto-initialize when DOM is ready
    function initWidget() {
        // Get configuration from script tag or data attributes
        const script = document.currentScript ||
            document.querySelector('script[src*="chatbot-widget.js"]');

        // Log version for debugging - shows what to use in script tag
        console.log('Chatbot widget version:', WIDGET_VERSION);
        console.log('Use in script tag: <script src="chatbot-widget.js?v=' + WIDGET_VERSION + '"></script>');
        console.log('To use this version in your script tag, add: ?v=' + WIDGET_VERSION);

        const config = {
            apiUrl: script?.dataset?.apiUrl || null,
            voiceAgentUrl: script?.dataset?.voiceAgentUrl || null,
            theme: script?.dataset?.theme || 'light',
            position: script?.dataset?.position || 'bottom-right',
            primaryColor: script?.dataset?.primaryColor || '#007bff',
        };

        // Initialize widget
        window.chatbotWidget = new ChatbotWidget(config);
    }

    // Initialize when DOM is ready - wrap in try-catch to prevent plugin errors from breaking widget
    (function () {
        try {
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', () => {
                    try {
                        initWidget();
                    } catch (error) {
                        console.warn('Chatbot widget initialization error (non-critical):', error);
                        // Try to initialize anyway after a short delay
                        setTimeout(() => {
                            try {
                                initWidget();
                            } catch (e) {
                                console.error('Chatbot widget failed to initialize:', e);
                            }
                        }, 500);
                    }
                });
            } else {
                try {
                    initWidget();
                } catch (error) {
                    console.warn('Chatbot widget initialization error (non-critical):', error);
                    // Try again after a short delay
                    setTimeout(() => {
                        try {
                            initWidget();
                        } catch (e) {
                            console.error('Chatbot widget failed to initialize:', e);
                        }
                    }, 500);
                }
            }
        } catch (error) {
            console.error('Chatbot widget setup error:', error);
        }
    })();

})();
