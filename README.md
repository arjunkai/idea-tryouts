<p align="center">
  <img src="client/public/icon-512.png" alt="" width="88">
</p>

<h1 align="center">Idea Tryouts</h1>

<p align="center">
  AI agents think up ideas for you, argue over them and grade each other's.<br>
  You decide which ones are worth building.
</p>

<p align="center">
  <a href="https://github.com/arjunkai/idea-tryouts/releases/latest/download/idea-tryouts-windows-x64.zip"><img alt="Download for Windows" src="https://img.shields.io/badge/Download_for-Windows-0078D4?style=for-the-badge&logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTAgMy40IDkuOCAydjkuNUgwek0xMC45IDEuOSAyNCAwdjExLjVIMTAuOXpNMCAxMi42aDkuOHY5LjVMMCAyMC42ek0xMC45IDEyLjZIMjRWMjRsLTEzLjEtMS45eiIvPjwvc3ZnPg=="></a>
  <a href="https://github.com/arjunkai/idea-tryouts/releases/latest/download/idea-tryouts-macos-arm64.zip"><img alt="Download for macOS" src="https://img.shields.io/badge/Download_for-macOS-D1D1D6?style=for-the-badge&logo=apple&logoColor=white"></a>
  <a href="#linux-and-macs-with-an-intel-chip"><img alt="Run from source on Linux" src="https://img.shields.io/badge/Run_from_source_on-Linux-D1D1D6?style=for-the-badge&logo=linux&logoColor=white"></a>
</p>

<p align="center">
  <a href="https://github.com/arjunkai/idea-tryouts/releases/latest"><img alt="Newest version" src="https://img.shields.io/github/v/release/arjunkai/idea-tryouts?label=version&color=blue"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://github.com/arjunkai/idea-tryouts/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/arjunkai/idea-tryouts/actions/workflows/tests.yml/badge.svg?branch=main"></a>
</p>

<p align="center">
  <a href="#how-a-round-goes">How a round goes</a> &nbsp;·&nbsp;
  <a href="#connect-an-ai">Connect an AI</a> &nbsp;·&nbsp;
  <a href="docs/GUIDE.md">User guide</a>
</p>

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/town-dark.webp"><img src="docs/img/town-light.webp" alt="The town from above while a round runs: seven office buildings, most with their AI's name over them, and a card that says how far the round is" width="100%"></picture></p>

You ask for something, such as "an app I could build in a weekend that freelancers would pay for". The AIs
you connect each have a building in the town with its own agents in it. Everybody writes an idea alone, a colleague argues against
it, and the writer improves it. Then they grade each other's, without knowing whose it is.

You say yes or no to each before you see a grade, so they can't sway you. What you'd really build, you
save and try out on a few real people.

It all runs on your computer. The town shows who is at work, and every scooter on its roads is a
request to an AI.

## Download

Nothing else to install, and no account.

**Windows 10 or 11**

1. Download [the zip](https://github.com/arjunkai/idea-tryouts/releases/latest/download/idea-tryouts-windows-x64.zip) (50 MB) and unzip it: right-click it, Extract All.
2. Double-click `Idea Tryouts` in the folder. It isn't signed, so Windows may ask first. At "Windows protected your PC" press **More
   info**, then **Run anyway**. At "The publisher could not be verified" untick **Always ask before opening this file** and press **Run**.
   With Smart App Control on, as on some Windows 11 computers, Windows blocks it and makes no exception for a single app.

**Mac with an Apple chip** (M1 or newer), macOS 13.5 or later

1. Download [the zip](https://github.com/arjunkai/idea-tryouts/releases/latest/download/idea-tryouts-macos-arm64.zip) (54 MB), unzip it and drag `Idea Tryouts` into Applications.
2. Double-click it. It isn't signed, so macOS blocks it the first time. Press **Done**, not Move to Trash.
3. Open **System Settings, Privacy & Security**, scroll down to Security and press **Open Anyway** beside Idea Tryouts. The button is there only
   after step 2. Confirm with your password or Touch ID.

Or run this once in Terminal instead of steps 2 and 3. It takes away the mark macOS puts on downloads, and changes nothing else:

```
xattr -dr com.apple.quarantine "/Applications/Idea Tryouts.app"
```

The Mac app is new. It has been tried on one of GitHub's Macs, but nobody has used it on a Mac of their own yet. If something is off,
[tell me](https://github.com/arjunkai/idea-tryouts/issues/new).

**With no AI connected, the first round is practice**: made-up ideas from an AI that isn't one, about a minute and a half. It shows you how
a round goes. Then you connect a real AI. If Ollama is already running on your computer, the app finds it and starts with that. The app has a window of its own, and stops by itself after you close it. A round that is running is finished first.

### Linux, and Macs with an Intel chip

There is no download for these, so you run the code. You need [Node 24](https://nodejs.org) and Git. It works the same way on Windows and on
newer Macs.

```
git clone https://github.com/arjunkai/idea-tryouts.git
cd idea-tryouts
npm install
npm start
```

Then open http://127.0.0.1:8787. The tests run on Windows, Linux and macOS.

## How a round goes

1. **You ask**, or leave the box empty and pick a kind of idea. Beside it stands what you get: how many
   ideas, how long it takes and what it costs.
2. **They write.** One idea each, alone. A colleague names the weakest point, and the writer mends it.
   Ideas that turn out to be the same count once.
3. **You go first.** Yes or no to each idea. After the last one you see the grades.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/round-dark.webp"><img src="docs/img/round-light.webp" alt="A finished round of ideas for freelancers: the ideas you said yes to, then those you said no to, each with its writer's face and two grades" width="100%"></picture></p>

4. **An idea has two grades**, how original it is and how useful, and never one number for both. Open it
   to see who gave what, what speaks for it and against it, and what was changed because of that.
5. **You try it out.** Each idea comes with a small test: what to do, how many yeses mean build it, how
   few mean drop it. Ask people, count their answers, and it tells you when it's sure.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/idea-dark.webp"><img src="docs/img/idea-light.webp" alt="An idea's page: what it is, its two grades and who gave them" width="49%"></picture>&nbsp;<picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/try-dark.webp"><img src="docs/img/try-light.webp" alt="A saved idea being tried out: what to do, when to build it, when to drop it, and a dot for each person asked" width="49%"></picture></p>

**What it doesn't do.** The grades are the opinions of AIs. Nobody has shown yet that they pick better
ideas than chance would; the app counts how often they agree with you, and says it. No AI here looks
anything up on the web.

## Connect an AI

In the app: Settings, AI providers, Connect. One is enough, and each brings four agents of its own. With
several, the ideas don't all come from one model's habits.

| | What it costs | Does it learn from your words? |
|---|---|---|
| [Ollama](https://ollama.com) | Free, on your own computer | No, nothing leaves it |
| Claude, through your own [Claude Code](https://claude.com/claude-code) | Part of your own Claude plan. Anthropic may take other apps from usage credits, which are paid for separately; you can use an API key instead | Not if you've turned that off at Claude |
| [Groq](https://console.groq.com/keys) | Free key, a limit each day | No |
| [Gemini](https://aistudio.google.com/apikey) | Free key, a limit each day | It may |
| [OpenRouter](https://openrouter.ai/settings/keys) | Free key, 50 requests a day | It may |
| [NVIDIA](https://build.nvidia.com/settings/api-keys) | Free key, for trying things out only | It may |

Before a round you can switch on "Only use AIs that don't learn from my words". The
[user guide](docs/GUIDE.md) has the steps for each, and what to do when one stops.

## Your data

Your questions, ideas and answers are one file in the folder `data`, copied once a day. Any key you give the app is in the
file `.env`, on your computer only. An AI is sent your question, the kind of ideas you picked, the
lines about yourself if you use them, the titles of your latest ideas, the agents' own notes, and the ideas it argues against
or grades. Claude Code adds a little of its own to every request, your e-mail address included, as it does whenever you use
it. At each start, and once a day while it is open, the app asks GitHub whether there is a new version; you can switch that off.

There is a small page for your phone as well, over your own private [Tailscale](https://tailscale.com)
link. It is off until you set it up. [Security](docs/security.md) says what it can and can't do.

## More to read

- [User guide](docs/GUIDE.md): every AI, every setting, and what to do when something goes wrong.
- [How ideas are graded](docs/grading-design.md), and how little the grades have been shown to know.
- [Decisions](docs/decisions.md): every choice made while building it, one line each.
- [Changelog](CHANGELOG.md) and [roadmap](ROADMAP.md).

Something wrong or unclear? [Open an issue](https://github.com/arjunkai/idea-tryouts/issues/new) with what you
did and what you saw. Something about security goes [here](SECURITY.md) instead. To change something yourself, start with [CONTRIBUTING](CONTRIBUTING.md) and the
[layout of the code](docs/architecture.md).

[MIT licence](LICENSE). Fonts and icons keep [their own](ASSETS.md). Idea Tryouts is not made by, or connected with,
Anthropic or any other company whose AI it uses. Built with Claude Code.
