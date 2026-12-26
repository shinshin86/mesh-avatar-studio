# Create an avatar with a cloud agent

[日本語](cloud-agents.ja.md) · [简体中文](cloud-agents.zh.md)

Send one illustration from your phone to an agent with its own cloud computer, such as
Dot, Muse or Grok Bot. It can build an avatar and, when its service supports it, put it
on a page you can open and try. Allow around 30 minutes; a run with Dot took 28 minutes.
Editing in Studio is outside this flow. For later edits, use **Import .mavatar** in
Studio to open the result with its original image included.

## What has been tried

As of November 2026:

| Agent | Create | Show |
|---|---|---|
| Dot (OpenAI) | Verified | Verified. Hosted on Sites for the owner only and opened from a phone. Microphone lip sync also worked. |
| Muse (Meta) | Verified | Verified. The finished avatar moves as expected. |
| Grok Bot (xAI) | Verified, including expression switching on the agent's computer | No working method found. Pages cannot run scripts, and attempts to expose a server on the computer through a tunnel failed. Receive the `.mavatar` file and open it in the Player. |

“Verified” means the maintainer tried it. Service features change; these results describe
what worked at the time.

## Message to send

Attach one image and send the message below. A front-facing PNG with the head and shoulders
visible and a transparent background works best.

```text
Create an avatar from this image with https://github.com/shinshin86/mesh-avatar-studio
```

The agent reads the steps from [the create-avatar skill](../skills/create-avatar/SKILL.md) in
the repository. If it can generate images, it asks first whether it may send your illustration
to image generation.

### Detailed message

If the agent does not find the steps by itself, send this message instead. It contains all of
them.

```text
Please create a 2D avatar for Mesh Avatar Studio from the one attached image.

Repository: https://github.com/shinshin86/mesh-avatar-studio

Steps
1. Check the environment: look for Node.js (22.17+), Git, Python (3.10+) and uv.
   Install anything missing.
2. Set up: run `npx create-mesh-avatar-studio`. In the folder it creates, run
   `npx playwright install chromium` and `npm run doctor`. Resolve any warnings.
3. Create: follow `docs/agent-guide.md` in that folder, in order from the beginning.
   Do not skip the checks at each step.
4. Draw variants (step 6 of the guide): if image generation is available, draw closed
   eyes and mouth shapes. I consent to sending this image to image generation.
5. Export: run `npm run pack-avatar -- projects/<name>` to create a .mavatar file.
6. Show it: if your environment lets me open a web page you create (a site or space,
   for example), make a page showing the avatar and host it so only I can view it.
   Otherwise, give me the .mavatar file.

Page contents
<script type="module" src="https://cdn.jsdelivr.net/npm/mesh-avatar-element@0/dist/standalone.js"></script>
<mesh-avatar src="./character.mavatar"></mesh-avatar>
If the hosted page cannot load files, embed the .mavatar in the page instead: see
"If the page cannot load files" in docs/cloud-agents.md in the repository.
Add buttons to switch expressions and to move the mouth with the microphone
(examples are in packages/element/README.md in the repository).

Rules
- Do not commit the image or generated files to the Mesh Avatar Studio repository.
  Do not push to that repository.
- In step 6, you may save what is needed to host a page that only I can view.
- Always ask me before making anything publicly accessible.
- At the end of each step, write progress to projects/<name>/HANDOVER.md so the work
  can resume after an interruption. Read it first when resuming.
```

If you do not want to send the illustration to image generation, replace step 4 with
“Skip drawn variants.” Blinking and mouth movement will then use mesh deformation alone.

The commit rule names the Mesh Avatar Studio repository deliberately. Some hosting services
require commits to their own storage to publish a page; a blanket “never commit anything”
can prevent step 6 from completing.

## If the page cannot load files

Some services stop a hosted page from making network requests. The avatar then stays blank
with `src`, even if the same page worked in a preview. A Muse Space has blocked requests this way.
Ask the agent to put the `.mavatar` inside the page and pass it to `load()`:

```html
<script type="text/plain" id="avatar-data">AVATAR_BASE64</script>
<mesh-avatar></mesh-avatar>
<script type="module">
import 'https://cdn.jsdelivr.net/npm/mesh-avatar-element@^0.6.2/dist/standalone.js';
const base64 = document.querySelector('#avatar-data').textContent;
const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
await document.querySelector('mesh-avatar').load(bytes);
</script>
```

Replace `AVATAR_BASE64` with the file's contents, encoded as Base64:

```sh
node -e '
const fs = require("node:fs");
const [avatar, page] = process.argv.slice(1);
const data = fs.readFileSync(avatar, "base64");
fs.writeFileSync(page, fs.readFileSync(page, "utf8").replace("AVATAR_BASE64", data));
' projects/<name>.mavatar path/to/index.html
```

Keep the import and the `load()` call in the same module script, as above. The element is then
ready when `load()` runs, and it does not request the default sample avatar first.

This needs `mesh-avatar-element` 0.6.2 or later: earlier CDN builds stay blank even with an
embedded avatar when requests are blocked. `@^0.6.2` never resolves to an older cached build,
while `@0` can for several days. If the page cannot load scripts from the CDN either, use a
local build as described in [If something goes wrong](#if-something-goes-wrong).

## Your illustration and privacy

The illustration goes to the agent's provider. If you request drawn variants, it also goes
to image generation. A `.mavatar` contains almost the entire illustration, even without
the optional original image; see [Avatar format](format.md). Making the page public also
makes the artwork available to download. Start with a page only you can view, and decide
for yourself whether to make it public.

## If something goes wrong

- **Chromium download fails:** ask the agent to download the same version from another
  official distribution source.
- **The agent's computer or the hosted page cannot reach the CDN:** run
  `npm run build:runtime && npm run build:element` in the repository, place
  `packages/element/dist/standalone.js` alongside the page and load that local file
  (`./standalone.js`) instead of the CDN URL.
- **The avatar works in a preview but stays blank on the hosted page:** see
  [If the page cannot load files](#if-the-page-cannot-load-files).
- **The agent's interactive browser lacks WebGL2 and cannot check the hosted page:**
  ask it to verify the same page in Playwright Chromium before hosting it.
- **The page feature cannot run scripts (such as Grok Bot's Pages):** the avatar cannot
  run there. Receive the `.mavatar` file and open it in the
  [Player](https://shinshin86.github.io/mesh-avatar-studio/play/).
