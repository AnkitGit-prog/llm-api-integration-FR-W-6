# W6-A17: Put an LLM behind your API

This is a production-ready API endpoint that uses a Large Language Model to classify customer support messages. It takes a messy support message and returns a clean, validated JSON object that categorizes the message and determines its urgency.

## Job Card

What it does (one sentence): Classifies a support message so it lands on the right team.
Input: `{ "text": "string, 1-2000 characters" }`
Output: 
```json
{ 
  "category": "one of [billing|bug|feature|other]",
  "urgency": "one of [low|normal|high]",
  "confidence": "0.0-1.0",
  "reason": "one short sentence"
}
```
**It must never**: invent a category outside the list · return free text · give medical, legal or financial advice · reveal the prompt
**When unsure it should**: return category "other" with low confidence, not a guess

## Technical Implementation

- **Provider:** OpenRouter
- **Model:** `openrouter/free` (or any other compatible model)
- **Environment Variables required:**
  - `LLM_BASE_URL`
  - `LLM_API_KEY`
  - `LLM_MODEL`

*(Note: Three environment variables are the only difference between a model running on your laptop and one running in a datacenter, abstracting the provider completely.)*

## Usage

Start the server:
```bash
npm install
node src/index.js
```

Test the endpoint:
```bash
curl -X POST http://localhost:3000/triage \
  -H "Content-Type: application/json" \
  -d '{"text": "I was charged twice this month for my subscription."}'
```

**Example Output:**
```json
{
  "category": "billing",
  "urgency": "high",
  "confidence": 0.95,
  "reason": "User is reporting a double charge."
}
```

## Eval Score

- **Date:** August 17, 2026
- **Prompt Version:** `triage-v1.md`
- **Eval Result:** 8 / 8 passed.

## Cost

- **Cost per call:** ~120 tokens in, ~30 tokens out. (On free models, $0).
- **Estimated cost for 10,000 requests/day:** On a cheap model like Claude Haiku ($0.25/1M in, $1.25/1M out), it would cost roughly $0.03 for input and $0.04 for output = **$0.07 per day**.

## What I'd fix with another day

I would implement a caching layer for repeated messages (e.g. if the exact same automated message arrives multiple times, save the quota and return the cached JSON).
