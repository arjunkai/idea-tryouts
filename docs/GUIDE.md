# User guide

What the [README](../README.md) leaves out. If something went wrong, go straight to
[When something goes wrong](#when-something-goes-wrong).

- [Starting it](#starting-it)
- [Connecting an AI](#connecting-an-ai)
- [A round, and the grades](#a-round-and-the-grades)
- [Trying an idea out](#trying-an-idea-out)
- [New versions](#new-versions)
- [Copies of your town](#copies-of-your-town)
- [On your phone](#on-your-phone)
- [Removing it](#removing-it)
- [When something goes wrong](#when-something-goes-wrong)
- [For developers: the commands](#for-developers-the-commands)

## Starting it

Unzip the download and double-click `Idea Tryouts` in the folder. Keep the folder where you like: your town
lives in it. It opens in a window of its own, made by Edge or Chrome, apart from your normal browsing.

On a Mac, unzip the download, drag `Idea Tryouts` into Applications and double-click it there. macOS blocks it the first time; the
[README](../README.md#download) says how to let it through. The app is only the window. The program itself, your town and your keys are in your Library, in
`~/Library/Application Support/Idea Tryouts/app`. That is what this guide calls the app's folder, and `data` and `.env` are in there. To open it,
choose Go to Folder in Finder's Go menu and paste that line.

On Windows, to find it like any other program, open Settings, General, and press Add beside Start menu. Nothing is put there
unless you press it, and Remove takes it out again.

When you close the window, a round that is running is finished first. Two minutes after the last thing is done, the program stops.

## Connecting an AI

A new town starts with a practice AI that makes its answers up, so you can see how a round goes. For real ideas open Settings, AI providers.
One AI is enough. Each brings four agents of its own.

**Ollama** is free and runs on your own computer. Nothing you write leaves it. Install it from
[ollama.com](https://ollama.com), then type this in a terminal:

```
ollama pull qwen3.5:4b
ollama pull gemma4:e2b-it-qat
ollama pull embeddinggemma
```

On a graphics card with 8 GB a round takes about eight minutes. Without one it is much slower.

**Claude** goes through your own [Claude Code](https://claude.com/claude-code). Install it, type `claude` in a terminal and
sign in once. The app then finds it by itself. There are two ways to pay, and you choose under "Paid with":

- *My Claude plan* is where it starts. The app asks at most 30 times a round, 60 times an hour and 300 times a week,
  and rests at 80% of your plan's week and 90% of its 5 hours, so the rest is left for your own work. Usage has these limits, and you
  can change them there. Anthropic may take what other apps ask from *usage credits*, which you
  pay for separately. If yours are off or used up, Claude rests and the round goes on with the other AIs.
- *My API key* bills you for each request. Claude then stops at $0.50 a round and $2 a day, unless you change that. Saving a key
  changes nothing yet: you press "Use this key".

**Gemini, Groq, OpenRouter and NVIDIA** need a key, which is free. A key is a long password that lets the app ask that AI in
your name. Press Connect, then "Where to get one": you sign in there, make a key, copy it, and paste it into the app.

| | Where the key is made | What free gets you |
|---|---|---|
| Groq | [console.groq.com/keys](https://console.groq.com/keys) | A limit each minute and each day. The key is shown once |
| Gemini | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | A small limit each day, and it is sometimes too busy to answer |
| OpenRouter | [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) | 50 requests a day, about one round |
| NVIDIA | [build.nvidia.com/settings/api-keys](https://build.nvidia.com/settings/api-keys) | For trying things out only, by its terms |

**Does it learn from your words?** It says so beside each AI. If you switch on "Only use AIs that don't
learn from my words" for a question, only Ollama, Groq and Claude are asked, and Claude only
if you turned that off at Claude and said so in Settings, Privacy, or pay with a key.
The others sit that round out. Settings, Privacy lists every AI you connected.

## A round, and the grades

You ask for something, or leave the box empty. Every agent writes one idea, a colleague argues against it, and the
writer improves it. Then the agents and a small jury grade the ideas without knowing whose they are.

You say Yes or No to each idea before you see a grade. "Skip to the grades" shows them early, and you can still answer.

Every idea has two grades, for how original and how useful it is. They are never made into one. They are the opinions of
AIs, and nobody has shown that they pick better ideas than chance would. "What the grades mean" says what each letter
stands for and how often the grades have agreed with you. [How ideas are graded](grading-design.md) has the whole story.

An idea's page also has the strongest objection with what its writer changed, every grader's reason, and what the checks
found: its riskiest guess, what the judges on your computer doubt, what made-up customers said, and similar past launches. The checks need Ollama. They are there to argue with.
No AI looks anything up on the web. "Search the web" opens Google with the idea's one sentence, so you can see whether it exists already.

## Trying an idea out

Save an idea, and it says what to do first, how many yeses mean build it and how few mean drop it. Ask real
people, and press Said yes or Said no for each. It says "Build it", "Drop it" or "Your call" as soon as that is sure.
"Change the test" has other kinds of test, and lets you set your own numbers until you have begun to count.

## New versions

When the app starts, and once a day while it is open, it asks GitHub whether there is a newer version. It sends nothing but its name and its version, and
you can switch it off in Settings, Updates. When there is one, a box says what is new as the app opens. **Not now** closes it until you open the
app again, **Skip this version** closes it for good. "New version" stands in the menu under Settings until you update or skip.

**Update and restart** downloads it, checks that it is the file GitHub lists, copies your town and swaps the folders. **Cancel** stops the
download, **Hide** lets it go on out of sight. If any step fails, the old version starts again and says why. **Go back**, also under Updates, returns to the version before, which stays beside the new one in a
folder that ends in `.before` until the next update. On a Mac this renews the program in your Library, not the app in Applications,
and you never need to change that one by hand. If you do put a newer one there, it brings its program along and your town stays. If you run the code from
Git, the app shows you the page instead, and you update with `git pull`.

## Copies of your town

Your town is one file, `data/agent-city.sqlite`. While the app runs it is copied once a day into `data/backups`, and the
newest five copies are kept. To keep them on another drive, add a line to the file `.env` in the app's folder, such as
`AGENT_CITY_BACKUP_DIR=E:\town-copies`. If your disk breaks, a copy on the same disk doesn't help.

If the file is damaged, the app doesn't start, and tells you which copy to put back. By hand it goes like this: close the app, move every file
whose name begins with `agent-city.sqlite` out of `data`, then copy the newest file from `data/backups` there and call it `agent-city.sqlite`.

To move to another computer, close the app and copy the whole folder. From one Mac to another, copy `Idea Tryouts` from
`~/Library/Application Support` to the same place, and put the app into Applications. Between Windows and a Mac, copy only `data`.

## On your phone

Settings, Linked devices, sets up a small page for your phone: write an idea down, read a round's ideas, count the
answers of a test, see how a round is going, and stop it. It goes over [Tailscale](https://tailscale.com), a private link between
your own devices. Your computer is never opened to the internet. It is off until you set it up. It has been tried in Safari on
Apple's simulated iPhone, not yet on a real phone or over a real Tailscale. [Security](security.md#the-phone) says what it can and can't do.

## Removing it

Take it out of the Start menu in Settings, close it, and delete its folder. Your town goes with it, so copy
`data` first if you want to keep it. Its window has a folder of its own, `%LOCALAPPDATA%\AgentCity`, which you can delete too. ("Agent City" is what the
app was called while it was built, and some files still are.)

On a Mac, close it, move the app to the Trash, and the folder `~/Library/Application Support/Idea Tryouts` too. Your town is in that folder. What its window
kept is in `~/Library/WebKit/io.github.arjunkai.idea-tryouts`.

## When something goes wrong

What stopped an AI stands on Usage in a few words, with what helps.

- **"Unzip it first".** You double-clicked it inside the zip. Close that window, right-click the zip, Extract All, and start it from
  the new folder.
- **"Windows blocked a file that Idea Tryouts needs".** Smart App Control is on. It blocks apps that aren't signed, this one too, and makes no
  exception for a single app. Whether it is on stands in Windows Security, App & browser control.
  [Microsoft says](https://support.microsoft.com/en-us/windows/smart-app-control-frequently-asked-questions-285ea03d-fa88-4d56-882e-6698afdb7003) what it guards and what turning it off means.
- **"Idea Tryouts" Not Opened, on a Mac.** The app isn't signed, so macOS blocks it until you let it through once. Press Done, then
  open System Settings, Privacy & Security, scroll down to Security and press Open Anyway.
- **Ollama says "Not running".** Start Ollama, then press Try again beside it.
- **Claude says "Not installed" or "Not signed in".** Type `claude` in a terminal. If it isn't found, install Claude Code. If it asks you to
  sign in, do, and press Try again.
- **Claude says "Your plan's limit reached".** Your plan is used up, or past the line this app keeps free for your own work.
  It goes on by itself.
- **"Key refused" or "No key".** In Settings, AI providers, press Options beside that AI and paste a new key.
- **"Daily limit reached" or "Too many requests at once".** Its free allowance is used up, or it was held back for a moment. The others carry
  on, and Usage says when it is back.
- **"Another program is using port 8787".** Close that program, or give this app another port. Add `AGENT_CITY_PORT=8790` to the file `.env` in the app's folder.
- **Anything else.** The end of `data/app.log` often says why.
  [Open an issue](https://github.com/arjunkai/idea-tryouts/issues/new/choose), but never attach `.env` or `data`: your keys and ideas are in there.

## For developers: the commands

You need the code from Git and Node 24 for these. [CONTRIBUTING](../CONTRIBUTING.md) says how to begin.

| Command | What it does |
|---|---|
| `npm start` | The app on http://127.0.0.1:8787, built first if something changed. `-- --app` gives it its own window, `-- --mock` a practice town |
| `npm run dev` | Server and pages for working on the code, on http://127.0.0.1:5173 |
| `npm run dev:mock` | The same with the practice AI only, and a town of its own in `data/mock` |
| `npm run round -- --towers mock --memory` | One round in the terminal, in a town that is thrown away. `--help` lists the options |
| `npm test`, `npm run typecheck`, `npm run lint` | The tests, the types and the style of the code |
| `npm run fixtures` | Make the recorded towns in `fixtures/events` anew |
| `npm run replay -- season-one --speed 20` | Play a recorded town. No AI is asked |
| `npm run docs:events` | Write [events.md](events.md) from real events |
| `npm run balance` | Play 30 practice rounds on three seeds and check how fast agents rise. `-- --write` writes [balance.md](balance.md) |
| `npm run world:restore` | The copies of your town; `-- <name>` puts one back. Close the app first |
| `npm run rebuild` | Build the tables anew from the event log. Close the app first |
| `npm run claude:check` | Is Claude Code found, and how much of the plan is used. `-- --call` asks it one small thing |
| `npm run lab -- selftest build run` | The Grader lab: test the made-up customers, fetch past launches, measure the judges |
| `npm run eval:round -- --red-team --rounds 5` | One agent tries to cheat the graders. Fails if it pays |
| `npm run eval:ideas`, `npm run eval:rubric` | Compare two ways of asking for ideas, or of grading them. `--help` lists the options |
| `npm run check:a11y` | The accessibility rules a machine can check, on every page. Start `npm run dev:mock` first |
| `npm run check:still` | Fails when anything on a page moves by itself during a round. Start `npm run dev:mock` first |
| `npm run app:shortcut` | Put the app in the Windows Start menu. `-- -Remove` takes it out |
| `npm run release -- 1.0.1` | Make the zip of a new version, for the system it runs on. Publishes nothing |

`AGENT_CITY_PORT` and `AGENT_CITY_CLIENT_PORT` move the two ports, `AGENT_CITY_DATA_DIR` moves the town, and
`AGENT_CITY_REAL_PROVIDERS=off` keeps every outside AI out.

More to read: [the layout of the code](architecture.md), [the events](events.md),
[the AIs and their terms](providers.md), [the words on the pages](writing-style.md),
[the decisions](decisions.md), [fonts and other people's work](../ASSETS.md).
