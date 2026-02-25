# Voice Integration Setup Guide

## Quick Fix

The error "Voice integration not loaded" means the `voice-integration.js` script is not being loaded correctly.

## Solution

### 1. Load voice-integration.js from the main project (not voice-agent-service)

The `voice-integration.js` file is in your main project at:
```
chatbot/static/js/voice-integration.js
```

### 2. Load it BEFORE chatbot-widget.js

```html
<!-- Voice Integration (MUST be loaded first) -->
<script src="/static/js/voice-integration.js?v=9.0" 
        data-voice-agent-url="http://localhost:8003"
        data-auto-init="true"></script>

<!-- Then load chatbot widget -->
<script src="/static/js/chatbot-widget.js?v=9.0" 
        data-api-url="http://localhost:8002"></script>
```

### 3. Make sure voice-agent-service is running

```bash
cd /home/ilsa-interactive/ilsa/voice-agent-service
python -m src.voice_agent
```

Service should run on `http://localhost:8003`

## File Locations

### Main Project (swiss-cottage-ai-assist)
- `chatbot/static/js/voice-integration.js` ✅ Load this
- `chatbot/static/js/chatbot-widget.js` ✅ Load this

### Voice Agent Service (voice-agent-service)
- `src/static/js/voice-widget.js` ✅ Auto-loaded by voice-integration.js
- `src/voice_agent/main.py` ✅ Must be running

## Complete HTML Example

```html
<!DOCTYPE html>
<html>
<head>
    <link rel="stylesheet" href="/static/css/chatbot-widget.css">
</head>
<body>
    <!-- Your content -->
    
    <!-- Voice Integration (load first) -->
    <script src="/static/js/voice-integration.js?v=9.0" 
            data-voice-agent-url="http://localhost:8003"
            data-auto-init="true"></script>
    
    <!-- Chatbot Widget (load second) -->
    <script src="/static/js/chatbot-widget.js?v=9.0" 
            data-api-url="http://localhost:8002"></script>
</body>
</html>
```

## Troubleshooting

### Error: "Voice integration not loaded"
- ✅ Check that `voice-integration.js` is loaded BEFORE `chatbot-widget.js`
- ✅ Check the script path is correct (`/static/js/voice-integration.js`)
- ✅ Check browser console for script loading errors

### Error: "Voice agent service not available"
- ✅ Make sure voice-agent-service is running on port 8003
- ✅ Check `CHATBOT_API_URL` environment variable is set correctly
- ✅ Check CORS settings in voice-agent-service

### Voice button doesn't work
- ✅ Check browser console for errors
- ✅ Verify `window.voiceIntegration` exists (type in console)
- ✅ Check microphone permissions in browser

## Verification

1. Open browser console
2. Type: `window.voiceIntegration`
3. Should see: `VoiceIntegration {voiceAgentUrl: "...", ...}`
4. If `undefined`, voice-integration.js is not loaded






