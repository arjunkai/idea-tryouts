# Other people's work in here

The download has every licence in full in `LICENSES.txt`.

## Fonts and icons

| What | By | From | Licence | Used for |
|---|---|---|---|---|
| Hanken Grotesk | The Hanken Grotesk Project Authors | `client/src/fonts`, with its licence beside it | SIL Open Font License 1.1 | The words on the pages |
| Bricolage Grotesque | The Bricolage Grotesque Project Authors | `client/src/fonts`, with its licence beside it | SIL Open Font License 1.1 | The name at the start |
| Fredoka | The Fredoka Project Authors | `@fontsource/fredoka` | SIL Open Font License 1.1 | Letters in the 3D town |
| Lucide | Lucide Contributors | `lucide-react` | ISC | Icons |

## The 3D town

Drawn with [three.js](https://threejs.org), React Three Fiber, drei (all MIT) and postprocessing (Zlib). No model, texture or sky
was downloaded: every building, agent, scooter and tree is made by the code in `client/src/town3d`.

## Made for this project

- **The agents' portraits** (`client/public/people`) and **the pictures of the town** (`client/public/town`) are pictures of the 3D town itself. The agents are made up.
- **The mark** is drawn by `scripts/make-icons.mjs`.
- **The two notes at the start** are made in the browser (`client/src/sound.ts`). There is no sound file and no other sound.
- No company's logo is used. Every AI is shown by its name.

## In the Windows download

[Node.js](https://nodejs.org) 24 (MIT, and the licences of what it contains), unchanged, as nodejs.org offers it.

## Never in here

The Grader lab can fetch past launches from Kickstarter and Show HN onto your own computer. Those files have no clear licence,
so none of them is in this repository, and none should be added.
