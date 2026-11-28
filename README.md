# CookMate Voice Chef

A hands-free cooking companion. Tap once to start, allow the microphone, then cook at your own pace. Try **“Repeat that,” “Next step,” “Can I use tamari instead of soy sauce?”** and **“Set a 30-second timer.”** The chef waits for you after each instruction. Voice commands update the same progress and timer you see on the screen.

The demo uses CookMate’s [Easy Egg Fried Rice](https://home-recipe-compass.lovable.app/recipes/fried-rice). It supports OpenAI Realtime and Inworld Realtime, with a text-input mode and a browser-spoken recipe guide. The spoken guide uses buttons and works without provider credentials.

## Run locally

Use Node.js 22 or later. The app has no package dependencies.

```sh
cp env.example .env.local
npm run dev
```

Set a private **CHEF_PASSCODE** and at least one of **OPENAI_API_KEY** or **INWORLD_API_KEY** in `.env.local`. Use your own API credentials and give the access code to your testers. Open [http://localhost:3001](http://localhost:3001). Chrome is a good starting point. Choose **Start voice cooking** or **Use text chat**.

```sh
npm test
npm run build
```

The build produces a single Worker module at `dist/server/index.js`. Set the same environment variables on your host. Use HTTPS for microphone access outside localhost. Configure a strong passcode and rate limits for `/api/session` if publishing to the open web. Voice sessions close after 25 minutes in the browser. Audio goes to the voice provider. The app does not store recordings or captions.

## Add it to a recipe website

For the quickest integration, deploy the companion and link to it from a **Cook with voice** button on the recipe page. A top-level link lets the browser request microphone permission directly.

For a native integration, use these pieces from this repository:

| File | What to adapt |
| --- | --- |
| `recipe.json` | Map your recipe’s title, ingredients, equipment and ordered steps to this shape. Set optional `timerSeconds` where a suggested countdown helps. |
| `chef.txt` | The chef’s conversational instructions, including when it advances and when it waits. |
| `worker.mjs` | Port `POST /api/session` to a server route or edge function. Resolve the selected recipe from your own data, then build the voice prompt on the server. Keep long-lived provider keys in server secrets. |
| `realtime.mjs` | Reuse the WebRTC microphone and speaker connection and wire its `onTool` callback to your cooking state. |
| `cooking.mjs` and `app.mjs` | Reuse step and timer state, and use the app as the example of connecting it to a recipe page. |

The browser receives a one-minute OpenAI session credential or the Inworld WebRTC answer. It never receives a long-lived provider key.

## Quick demo

1. Start on step 1 and say **“Repeat that.”**
2. Say **“Next step.”** The card moves to **Heat the oil**.
3. Say **“Start a five-second timer.”** The card shows the countdown and announces when it ends.
4. Ask **“How hot should the pan be?”** The chef answers while keeping you on the same step.
5. Say **“End voice.”** The session closes and releases the mic.
