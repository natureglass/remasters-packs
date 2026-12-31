# Remasters: approved packs

HD remasters for [remasters.amidar.dev](https://remasters.amidar.dev). The player reads `index.json` from here and offers these to everyone who opens the matching game.

## Vote

Every remaster has a post under [Discussions](../../discussions). React with a thumbs-up or a thumbs-down. The player picks the best rated one first, weighing the number of votes and how finished it is. Votes are collected every six hours.

## Add yours

1. Finish it in the Studio and choose **Save remaster**.
2. Unpack the zip into `packs/<game>/<your-remaster>/`, in small letters with hyphens.
3. Optional: add an `about.json` with `{ "gameTitle": "The game", "about": "One or two sentences." }`. For a free game, add `"home": "https://..."` with the page of its maker, and the front page links to it. A `README.md` shows up on the page of your remaster, and `preview.webp` is its picture in the list. The Studio makes that picture for you.
4. Open a pull request. A check tells you if something is wrong.

You can have several remasters for the same game. To update one, replace its files and raise the version.

## Starters

A starter holds the official sheets of a game: it lists the sprites, animations and levels as text, and holds no graphics. The Studio fills in the pictures from your own ROM. There is one for each ROM, as `starters/<game>/starter.json`.

- **A game without a starter:** explore it in the Studio, choose **Share my sheets** under Finish, and add the file here. The Studio opens the right page for it.
- **A game that has one:** open the game in the Studio and find more. Then **Add my new sheets to the official list** appears under Finish. It saves the newest list with yours after it. Add that file here.

A published starter only grows, because people may be painting its sheets. Everything in it stays as it is, and a new version has to add at least one sheet. The check compares it with the one on the site and tells what is new. As long as it fails, nothing is published.

To repair a mistake in a published starter, the owner of this repository can start **Publish list and votes** from the Actions page with the box for replacing ticked. People who saved the old sheets may then have to load new ones.

See [the format](https://github.com/natureglass/remasters/blob/main/docs/starters.md).

## Cheats

`cheats/<game>.json` lists the cheats for one version of a game. Copy the file of another game, put in the `sha256` and label of the ROM (both are in its starter, or in `pack.json` of a remaster), and add codes in Action Replay style. Try them first with **Add a code** in the player. See [the format](https://github.com/natureglass/remasters/blob/main/docs/pack-format.md#cheats).

## What is accepted

- Pictures, music and text only. No ROMs, no original graphics or music, no scripts.
- An add-on (such as another level) only if you made it yourself, or have permission from whoever owns the original.
- Art you made or may share, with credits and a licence in the pack.
- Homebrew and games whose owners allow it are welcome. For other games, expect us to be careful: redrawn characters still belong to someone.

Not accepted here? Anyone can still open your zip in the player.

## Licences

There is no single licence. Each pack states its own in `pack.json`. The scripts in this repository are MIT.

## If something of yours is here

Open an issue or use GitHub's takedown form, and it will be removed.
