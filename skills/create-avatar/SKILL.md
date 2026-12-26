---
name: create-avatar
description: Turn one illustration into an animated 2D avatar with Mesh Avatar Studio, from setup to a .mavatar file and, where possible, a private page that shows it. For agents with their own computer, such as Dot or Muse. Use when given github.com/shinshin86/mesh-avatar-studio and an illustration, or asked to make an avatar from a picture, move a picture, or change an avatar made this way (この画像をアバターにして、イラストを動かして、アバターを作って、让这张插画动起来). Not for working on Mesh Avatar Studio's own code.
---

# Create an avatar from one illustration

The person gives you one illustration and perhaps nothing else. Setup, commands and file
names are your work; do not ask the person about them. Write to the person in their language.

[docs/agent-guide.md](../../docs/agent-guide.md) is the procedure for making the avatar.
This file covers what comes before and after it.

## 1. Ask once, at the start

Creating an avatar takes around 30 minutes. Ask everything in one message before starting, so
the person does not have to come back in the middle:

- **Drawn variants.** If you can generate images, ask whether you may send the illustration to
  image generation to draw closed eyes and mouth shapes. Explain that blinking and talking look
  better with them, and that the avatar also works without them. Skip this question if you
  cannot generate images or the person has already answered it.
- **Model.** If the guide's model table does not list yours, say so here, as the guide asks.

If no image is attached, ask for one: a front-facing PNG showing the head and shoulders, ideally
with a transparent background. Do not use another picture instead.

## 2. Set up

Work in your home directory (`~`), or in another folder your service keeps when your computer
restarts. Do not use `/tmp`.

Look for an existing `mesh-avatar-studio` folder there first.

- **None:** check for Node.js 22.17+, Git, Python 3.10+ and uv, and install what is missing.
  Then run:

  ```sh
  npx --yes create-mesh-avatar-studio
  cd mesh-avatar-studio
  npx playwright install chromium
  npm run doctor
  ```

- **Found:** keep it; `projects/` inside it holds earlier avatars. Run
  `git pull --ff-only && npm ci`, then the last two commands above. If the pull fails,
  continue with the version that is there.

Resolve every warning from `npm run doctor` before continuing.

If `projects/` has an unfinished avatar for this request, read its `HANDOVER.md` and resume
from there instead of starting again.

## 3. Create the avatar

Follow `docs/agent-guide.md` in that folder from the beginning, including every check. Use the
answer from step 1 when the guide asks about drawn variants.

After each step of the guide, write what is done, what is next and what still looks wrong to
`projects/<name>/HANDOVER.md`.

## 4. Export

```sh
npm run pack-avatar -- projects/<name>
```

This writes `projects/<name>.mavatar`. It does not overwrite a file: for a later version, add
`-o projects/<name>-2.mavatar`. The file includes the original illustration so the person can
edit the avatar in Studio; add `--no-source` if they do not want that.

## 5. Show it

If your service can host a page that only the person can open, make one. Put the `.mavatar` file
next to it as `character.mavatar`:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/mesh-avatar-element@0/dist/standalone.js"></script>
<mesh-avatar src="./character.mavatar"></mesh-avatar>
```

Some services stop a hosted page from making network requests, and the avatar then stays blank
with `src`, even if the page worked in a preview. A Muse Space has blocked requests this way.
In that case, put the avatar inside the page and pass it to `load()`:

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

Keep the import and `load()` in one module script, and keep `@^0.6.2`: earlier builds, which `@0`
can still return from a cache, stay blank when requests are blocked. If the page cannot load
scripts from the CDN either, run `npm run build:runtime && npm run build:element`, put
`packages/element/dist/standalone.js` next to the page and import `./standalone.js` instead.

Add buttons that switch expressions and one that moves the mouth with the microphone; see
`packages/element/README.md`. Open the hosted page yourself, not only a preview, and check that the
avatar appears and moves before you share it. If something fails, see "If something goes wrong" in
`docs/cloud-agents.md`.

Otherwise, give the person the `.mavatar` file and the
[Player](https://shinshin86.github.io/mesh-avatar-studio/play/), which opens it in Chrome or Edge
without installing anything.

## 6. Report

Give the person the page or the file. Say which parts still look wrong and whether drawn variants
were used, and suggest one or two things they can ask for next, such as another expression.

## Rules

- Never commit the illustration or anything made from it to the Mesh Avatar Studio repository,
  and never push to that repository. Saving to your service's own storage to host the private
  page is fine.
- Ask before making anything public. A `.mavatar` contains almost the whole illustration, so a
  public page lets anyone download it.
- Send the illustration to image generation only after the person agrees.
