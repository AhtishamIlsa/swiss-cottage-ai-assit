# Voice Setup - Fix for GROQ_API_KEY Error

## The Error

```
Initialization error: Groq API key is required. Set GROQ_API_KEY environment variable or pass api_key parameter.
```

## Solution

The voice-agent-service needs the `GROQ_API_KEY` environment variable to be set before starting.

### Step 1: Set Environment Variable

```bash
export GROQ_API_KEY=your_groq_api_key_here
```

Get your API key from: https://console.groq.com/

### Step 2: Start Voice Agent Service

```bash
cd /home/ilsa-interactive/ilsa/voice-agent-service

# Option 1: Use start script (checks for API key)
./start.sh

# Option 2: Manual start
export GROQ_API_KEY=your_key_here
export CHATBOT_API_URL=http://localhost:8002
python -m src.voice_agent
```

### Step 3: Verify

Check the service logs - you should see:
```
✅ Starting Voice Agent Service...
   GROQ_API_KEY: gsk_xxxxx...
   CHATBOT_API_URL: http://localhost:8002
   VOICE_AGENT_PORT: 8003
```

## Quick Fix Command

```bash
cd /home/ilsa-interactive/ilsa/voice-agent-service
export GROQ_API_KEY=your_groq_api_key_here
export CHATBOT_API_URL=http://localhost:8002
python -m src.voice_agent
```

## Make It Permanent

Add to your `~/.bashrc` or `~/.zshrc`:

```bash
export GROQ_API_KEY=your_groq_api_key_here
export CHATBOT_API_URL=http://localhost:8002
```

Then reload:
```bash
source ~/.bashrc  # or source ~/.zshrc
```

## Verification

After starting, test:
```bash
curl http://localhost:8003/health
```

Should return: `{"status":"healthy","service":"voice-agent"}`






