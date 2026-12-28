# Remasters: approved packs

HD remasters for [remasters.amidar.dev](https://remasters.amidar.dev). The player reads `index.json` from here and offers these to everyone who opens the matching game.

## Vote

Every remaster has a post under [Discussions](../../discussions). React with a thumbs-up or a thumbs-down. The player picks the best rated one first, weighing the number of votes and how finished it is. Votes are collected every six hours.

## Add yours

1. Finish it in the Studio and choose **Save remaster**.
2. Unpack the zip into `packs/<game>/<your-remaster>/`, in small letters with hyphens.
3. Optional: add an `about.json` with `{ "gameTitle": "The game", "about": "One or two sentences." }`. For a free game, add `"home": "https://..."` with the page of its maker, and the front page links to it.
4. Open a pull request. A check tells you if something is wrong.

You can have several remasters for the same game. To update one, replace its files and raise the version.

## Starters

A starter holds the official sheets of a game: it lists the sprites, animations and levels as text, and holds no graphics. The Studio fills in the pictures from your own ROM. There is one for each ROM, as `starters/<game>/starter.json`.

- **A game without a starter:** explore it in the Studio, choose **Save starter** under Finish, and add the file here.
- **A game that has one:** load it in the Studio, find more, and save it again. Your finds come after the sheets that are there. The check refuses a starter in which a published sheet is gone or changed, because people may be painting it.

See [the format](https://github.com/natureglass/remasters/blob/main/docs/starters.md).

## What is accepted

- Pictures, music and text only. No ROMs, no original graphics or music, no scripts.
- Art you made or may share, with credits and a licence in the pack.
- Homebrew and games whose owners allow it are welcome. For other games, expect us to be careful: redrawn characters still belong to someone.

Not accepted here? Anyone can still open your zip in the player.

## Licences

There is no single licence. Each pack states its own in `pack.json`. The scripts in this repository are MIT.

## If something of yours is here

Open an issue or use GitHub's takedown form, and it will be removed.
