# CookMate Voice Chef

A hands-free cooking companion. Tap once to start, allow the microphone, then cook at your own pace. Speak conversationally. **“I missed that,” “I’ve finished chopping,” “Can I use tamari?”** and **“Give me half a minute on the clock”** are all ways to interact. The chef waits for you after each instruction. Voice commands update the same progress and timer you see on the screen.

The demo uses CookMate’s [Easy Egg Fried Rice](https://home-recipe-compass.lovable.app/recipes/fried-rice). It supports OpenAI Realtime and Inworld Realtime, with a text-input mode and a browser-spoken recipe guide. The spoken guide uses buttons and works without provider credentials.

## Run locally

Use Node.js 22 or later. The app has no package dependencies.

```sh
cp env.example .env.local
```

Set a private **CHEF_PASSCODE** and at least one of **OPENAI_API_KEY** or **INWORLD_API_KEY** in `.env.local`. Use your own API credentials and give the access code to your testers. Run `npm run dev` and open [http://localhost:3001](http://localhost:3001). Chrome is a good starting point. Choose **Start voice cooking** or **Use text chat**.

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
5. Say **“We can stop the session here.”** The session closes and releases the mic.

## Check conversational voice

Run the following examples with the microphone, starting on **Prep the aromatics**. Try your own wording too, and repeat the checks with kitchen noise in the background.

| Say something like | Expected behavior |
| --- | --- |
| “I didn’t catch the bit about the onions.” | Restates the relevant part of step 1. |
| “Hold on, I’ve still got some chopping to do.” | Waits on step 1. |
| “What am I doing after the chopping?” | Previews **Heat the oil**. The card stays on step 1. |
| “Okay, the chopping’s all done.” | Advances to **Heat the oil**. |
| “How much of that do I put in?” | Gives 1 tablespoon of oil and keeps the current step. |
| “Could you give me half a minute on the clock?” | Starts a visible 30-second countdown. |
| “Actually, make that fifteen seconds.” | Replaces the countdown with 15 seconds. |
| “How long should I heat the oil?” | Gives the recipe timing and the shimmering cue. The running timer continues. |
| “Hang on, I have a question about the oil.” spoken over the chef | Stops talking and gives you the floor. |

### Try a technique follow-up

While on the egg step, ask **“What do you mean by whisking?”**, then **“How much whisking is enough?”**, then **“Should it have a lot of bubbles?”**. The chef should explain the motion, give a cue for these eggs, and follow what “it” refers to. The step stays on **Scramble the eggs** through all three questions. For the egg cue, see the [Culinary Institute of America’s egg cookery guide](https://www.ciachef.edu/wp-content/uploads/2024/07/egg-cookery.pdf).
