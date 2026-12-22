# GA Card Trainer

An installable web app for learning Grand Archive TCG cards. It shows a card with its name, cost, rules text and stats erased. You pick the name from four choices, then the effect from four choices, then the card is revealed. Cards you miss come back sooner (five-box spaced repetition).

Works in Chrome on Android (install it to your home screen), on desktop, and offline after the first load.

## What's in version 1

- **Name, then effect** questions. Wrong effects share the right one's bonus labels (Class Bonus, the same champion's bonus, Level, Element, Sheen) and, where possible, its card type and ability labels. Each option's own name is hidden in effect text.
- **Card size slider** on every question, from full size down to 15%, to practise at the size cards appear on stream. The size is remembered. The reveal always shows the full card.
- **Hard mode** (switch on the home screen): questions start without choices. **Hint** shows the four options; **Reveal** shows the answer, then you mark Got it or Missed it. Works for the name, then the effect, in Review and Practice.
- **Two views:** Card with text erased (default: keeps the frame, element and type line), and Art only.
- **Card pool toggles:** Standard-legal only (on by default), include tokens, include masteries, exclude champions.
- **Filters:** set (first editions merged into their set), element, and competitive play from Fractal of Insight (Any / Seen recently / Meta).
- **Review** (spaced repetition, due cards first, then up to 10/20/50 new cards a day) and **Practice** (random, no scheduling).
- **Stats:** accuracy, Leitner boxes, most-missed cards, export and import of progress, "save images for offline", and a list of cards whose art window looked off.

## Set it up (about 10 minutes, free)

You need a free GitHub account. No coding needed.

1. **Create a repository.** On GitHub, click **New repository**. Name it e.g. `ga-card-trainer`, make it **Public** (GitHub Pages is free for public repos), and create it.
2. **Upload the files.** On the new repo page, click **uploading an existing file**. Unzip `ga-card-trainer.zip` on your computer and drag in **the contents** of the `ga-card-trainer` folder, including the hidden `.github` folder. (On a Mac, press Cmd+Shift+. in Finder to show hidden folders.) Commit to `main`.
   - If the `.github` folder won't upload by drag and drop, create the file by hand: **Add file → Create new file**, name it `.github/workflows/sync-and-deploy.yml`, and paste in the contents of that file from the zip.
3. **Turn on Pages.** Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Allow the workflow to save data.** Repo **Settings → Actions → General → Workflow permissions → Read and write permissions**, then Save.
5. **Run the first sync.** Repo **Actions** tab → **Sync card data and deploy** → **Run workflow**. (Your upload may already have started a run that failed because Pages wasn't on yet. That's fine, just run it again.) The first run pulls every card, which takes about a minute (one request per second). When it finishes, the run's summary shows your site address, like `https://<your-username>.github.io/ga-card-trainer/`.
6. **Install on your phone.** Open that address in Chrome on Android, tap the **⋮** menu, then **Install app** (or **Add to Home screen**).

After that, the workflow runs every night by itself. You don't need to do anything.

## How card data is kept light on the API

The phone never calls the card search API. A nightly GitHub Action does:

| When | What it requests | Typical count |
| --- | --- | --- |
| Once a week | Every card, 50 per page (the API maximum) | ~56 requests, 1.1 s apart |
| Other nights | Only cards and printings changed since the last sync | 2 requests |
| Once a week | Fractal of Insight's Cards page | 1 request |

The script sends a `User-Agent` naming the app and your repo. It backs off on errors (honouring `Retry-After`), and keeps the previous data if anything fails or if a reply is missing more than a tenth of the cards (set `ALLOW_SHRINK: '1'` in the sync step's `env` to accept a smaller list). Pushing code only redeploys the site; it doesn't sync. The result is `public/data/cards.json` (roughly 300 KB as sent compressed by GitHub Pages), which each phone downloads once and stores. Phones check the tiny `manifest.json` at most once a day.

Card **images** do load from `api.gatcg.com`. Each one downloads once per phone and is then cached. The app prefetches only the next 3 cards. "Save images for offline" in Stats downloads the current pool's missing images on request, one per second.

### Be a good neighbour

- The Grand Archive API is free and publishes no rate limit. Consider posting in the #api-issues channel of the Grand Archive API Discord to say what this app does and confirm that image hotlinking is fine.
- Fractal of Insight is a one-person fan site with no published terms. Its source is on GitHub ([mDuo13/fractal-of-insight](https://github.com/mDuo13/fractal-of-insight)). Consider letting the maintainer know about the once-a-week read. To turn it off, set `FRACTAL: '0'` in the workflow's sync step `env`.

## Settings you might change

In `scripts/sync.mjs`:

- `META_TOP = 300`: how many cards (by appearances in the last ~60 days) count as "Meta".
- `RECENT_MIN = 10`: minimum recent appearances for "Seen recently".
- `FULL_EVERY_DAYS = 7`: how often to do a full pull.

In `public/js/quiz.js`:

- `ART_WINDOWS`: where the art crop sits for the Art only view.

In `public/js/eraser.js`:

- `eraser.js` constants (`NAME`, `PANEL`, `COST`, `LEVEL`, `CHAMP_COST`): where the name bar, text panel and cost circles are, in pixels of the 500x700 card image. The text panel is repainted from its own background colour; for the name, cost, level and stats only the characters are filled in, so ornaments and borders stay as printed. If a card looks wrong, tap **Erasing looks off?** on its reveal screen. Stats then lists those cards.
- `BOX` (in `eraser.js`): full-art printings get boxes over the name and rules text instead. The quiz prefers a Common to Super Rare printing when a card has one. For Ultra Rare and promo printings, `plainPanel` looks at the picture: a normal frame has a plain text panel, a full-art card doesn't.
- Wrong answers are always picked at the hardest level: same type, element and class for names; for effects, the same element set (Exalted included) and the same bonus labels.

When you change files in `public/`, also bump `SHELL_VERSION` in `public/sw.js`, so installed apps pick up the new version.

## Running it on your computer

```
npm run sync:full      # pulls real data into public/data (about 1 minute)
npm run serve          # then open http://localhost:8080
```

Tests (no network needed):

```
node test/sync.test.mjs                       # sync script against a stub API
node test/logic.test.mjs                      # scheduling, answer choices, effect text, image cache
node test/make-fixture.mjs /tmp/site          # test site with 100 real Phantom Monarchs cards
node test/ui.test.mjs /tmp/site /tmp/shots    # phone-sized browser test (needs Playwright + Chrome)
```

## Credits

Card data and images: [Grand Archive Index](https://index.gatcg.com) and its API, © Weebs of the Shore. Competitive statistics: [Fractal of Insight](https://fractalofin.site). This is an unofficial fan tool, not affiliated with or endorsed by Weebs of the Shore.
