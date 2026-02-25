/**
 * Chatbot Widget Loader
 * This file automatically loads the chatbot widget with the correct version
 * 
 * Usage in WordPress: Just include this loader file (no version needed!)
 * <script src="chatbot-widget-loader.js"></script>
 * 
 * Optional: Specify custom widget path via data attribute
 * <script src="chatbot-widget-loader.js" data-widget-path="/path/to/chatbot-widget.js"></script>
 * 
 * The loader will automatically fetch the widget with the correct version
 */

(function () {
    'use strict';

    // Widget version - UPDATE THIS when you deploy new changes
    // Format: YYYYMMDD (e.g., 20240101 for January 1, 2024)
    const WIDGET_VERSION = '20240101';

    // Widget file name
    const WIDGET_FILE = 'chatbot-widget.js';

    // Get widget path from script data attribute or auto-detect
    function getWidgetPath() {
        const scripts = document.getElementsByTagName('script');
        for (let script of scripts) {
            if (script.src && script.src.includes('chatbot-widget-loader.js')) {
                // Check for custom path in data attribute
                if (script.dataset && script.dataset.widgetPath) {
                    const customPath = script.dataset.widgetPath;
                    console.log('Using custom widget path from data attribute:', customPath);
                    return customPath;
                }
            }
        }
        return null; // Will use auto-detection
    }

    // Get the full base URL from this script's location (including protocol and domain)
    function getBaseUrl() {
        const scripts = document.getElementsByTagName('script');
        for (let script of scripts) {
            if (script.src && script.src.includes('chatbot-widget-loader.js')) {
                try {
                    const url = new URL(script.src);
                    // Get the full base URL (protocol + domain + path)
                    const pathname = url.pathname;
                    const lastSlash = pathname.lastIndexOf('/');
                    if (lastSlash !== -1) {
                        const basePath = pathname.substring(0, lastSlash + 1);
                        const baseUrl = url.origin + basePath;
                        console.log('Detected base URL from loader location:', baseUrl);
                        return baseUrl;
                    } else {
                        // If no path, return origin
                        console.log('Detected base URL (origin only):', url.origin);
                        return url.origin + '/';
                    }
                } catch (e) {
                    // If URL parsing fails, try to extract from src string
                    const src = script.src;
                    // Extract full URL
                    const urlMatch = src.match(/(https?:\/\/[^\/]+)(\/.*\/)/);
                    if (urlMatch) {
                        const baseUrl = urlMatch[1] + urlMatch[2];
                        console.log('Extracted base URL from src:', baseUrl);
                        return baseUrl;
                    }
                    // Try to get just origin
                    const originMatch = src.match(/(https?:\/\/[^\/]+)/);
                    if (originMatch) {
                        const baseUrl = originMatch[1] + '/';
                        console.log('Extracted base URL (origin only):', baseUrl);
                        return baseUrl;
                    }
                }
            }
        }
        // Default fallback - shouldn't reach here, but just in case
        console.warn('Could not detect base URL, using current origin');
        return window.location.origin + '/static/js/';
    }

    // Load the widget script with version
    function loadWidget() {
        // Check for custom path first
        const customPath = getWidgetPath();
        let widgetUrl;

        if (customPath) {
            // Use custom path from data attribute
            const separator = customPath.includes('?') ? '&' : '?';
            widgetUrl = customPath + separator + 'v=' + WIDGET_VERSION;
        } else {
            // Auto-detect full URL (including protocol and domain)
            const baseUrl = getBaseUrl();
            // Ensure baseUrl ends with /
            const normalizedUrl = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
            widgetUrl = normalizedUrl + WIDGET_FILE + '?v=' + WIDGET_VERSION;
        }

        console.log('Loading chatbot widget from:', widgetUrl);

        // Check if widget is already loaded
        const existingScript = document.querySelector('script[src*="' + WIDGET_FILE + '"]');
        if (existingScript) {
            console.log('Chatbot widget already loaded');
            return;
        }

        // Get data attributes from loader script to pass to widget
        function getLoaderDataAttributes() {
            const scripts = document.getElementsByTagName('script');
            for (let script of scripts) {
                if (script.src && script.src.includes('chatbot-widget-loader.js')) {
                    return script.dataset || {};
                }
            }
            return {};
        }

        // Create and append script tag
        const script = document.createElement('script');
        script.src = widgetUrl;
        script.async = true;

        // Copy data attributes from loader script to widget script
        const loaderData = getLoaderDataAttributes();
        for (const key in loaderData) {
            if (loaderData.hasOwnProperty(key)) {
                script.setAttribute('data-' + key, loaderData[key]);
                console.log('Passing data attribute to widget: data-' + key + '=' + loaderData[key]);
            }
        }

        script.onload = function () {
            console.log('Chatbot widget loaded with version:', WIDGET_VERSION);
        };
        script.onerror = function () {
            console.error('Failed to load chatbot widget from:', widgetUrl);
        };

        // Append to head or body
        const target = document.head || document.body;
        target.appendChild(script);
    }

    // Load widget when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', loadWidget);
    } else {
        loadWidget();
    }

})();
