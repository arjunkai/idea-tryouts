# Changelog

The newest first. What isn't there yet is in the [roadmap](ROADMAP.md).

## 1.0.9 (2027-01-01)

- **Opening the app several times at the same moment no longer makes one of the starts crash** on Windows. It could happen after a start that had been cut off.
- The packages the app is built from are up to date. Among them is `ws`, in which four ways to hang or crash the app's server are closed.

## 1.0.8 (2027-01-01)

- **The app's window no longer signs in with your Microsoft account.** On Windows, Edge did that by itself and began to sync your passwords,
  favourites and history into the window's own folder. If yours is signed in, the next start signs it out and deletes that copy.
  Your settings, unfinished texts and town stay, and so does everything in your own Edge. If you signed in to a website from a window the app opened, you sign in there again.
- The page no longer writes an error about a blocked script into the browser's log at each start.

## 1.0.7 (2026-12-31)

- **"Open town" opens at once**, also when the app started on another page, as it does after an update. It built the town first, for a second and a half,
  or played the whole opening with the logo.
- The small town in the menu is there together with its page. It came up to 0.15 seconds later and held the page for as long.

## 1.0.6 (2026-12-31)

- "Check now" opens the box about a new version when there is one. It only said so in small letters beside the button.
- When the app can't check for a new version, or an update fails, Settings has a link to the download page.

## 1.0.5 (2026-12-31)

- **At night the ground floor of a building stays whole from every angle.** From some sides the lit wall and the lift shaft tore into each other like a comb,
  most of all on OpenRouter's.

## 1.0.4 (2026-12-31)

- **A private question stays with AIs that don't learn from it, also when you change something during the round.** Claude was asked on after you set it to
  "May learn", or took out the key you pay it with.
- **The field for a key has one eye, not two**, and Edge no longer asks "Save your password?" when you connect an AI.
- **A narrow window can be used on every page.** On a round's page an idea's text stood one letter under the other, the list of rounds cut the
  names of ideas off already in half a screen, and names lay on top of figures in Usage.
- **An update goes on when you close the window.** It was cut off in the middle of the download, and nothing said so.
- **Go back, pressed in two windows at the same moment**, threw the older version away. Now it goes back once.
- **A shortcut you made on the desktop by hand** works again after an update from before 1.0.3.
- The key of an AI: a half typed one is still there when you close Options and open them again, and once it is removed the line no longer says that there is one.
- With "Check for updates automatically" switched off, no box about a new version opens by itself.
- "Search the web" leaves out a price however it is written.
- On a Mac, "Go back" lasts: the next start had put the newer version there again.
- A very long word is broken at the end of its line, and no longer lies over what stands beside it.
- The awards at the end of a season show all four winners side by side. The fourth stood over the names of the others.
- With every judge off, Settings says that only your agents grade. It had said that nobody would.
- When Claude's plan is used up, Usage says so, and no longer speaks of free requests for today.
- The code for pairing a phone stands as it is typed, and a list whose lines are long no longer lays them over each other.
- Many words are now the ones other apps use, such as Appearance, Effort, Input and Output, Request history, and Cancel in most questions.

## 1.0.3 (2026-12-30)

- **"Does it already exist? Search the web"** on an idea's page opens Google with the idea's own sentence. Nothing is sent before you press it, and ideas from a
  private round don't have it. We tried letting an AI answer this: about one answer in five was wrong, so the app leaves it to you.
- **The Windows download starts with a program of its own**, `Idea Tryouts.exe`. No black window at the start any more. A pin you made before still works.
- **A Mac stays awake while a round runs**, as long as it is plugged in.
- A saved idea whose writer gave no number asks how many people have to say yes. It had said "Answers so far" where nobody could answer yet.

## 1.0.2 (2026-12-28)

- **A new version is told as the app opens**, with what is new in it. You can put it off, skip it, or switch the asking off in Settings.
  In the menu it has a line of its own and leaves the app's name alone.
- **Cancel stops an update** that is downloading. "Not now" had only closed the box.
- **Privacy says who may learn from your words**, an AI to a line, and Claude's own switch is explained there.
- **Settings are laid out anew**: what belongs together stands in one box, and an explanation right under its name.
- **The app went black** when you pressed a building on the flat town (a narrow window, or a computer without 3D) and then opened
  another page, in new versions of Chrome and Edge. Mended; and should the app ever break, it says so and opens again.
- Full screen is a switch in Settings, General.
- What stands behind each AI in Settings is under "Options", and the answer to "Check now" stands beside its button.
- The address of the app no longer shows in the corner when the mouse is over a button.
- An AI that answers again is no longer called "Keeps failing" for the rounds before.

## 1.0.1 (2026-12-27)

- **A download for Macs with an Apple chip.** An app with a window of its own that needs nothing else, updates itself and can go back.
  Tried on one of GitHub's Macs, not yet by a person on their own.
- When a new version is out, the app's name in the menu stays on one line.
- When the app isn't answering, it says what to do in words that fit every system.
- A better example of what to ask for.

## 1.0.0 (2026-12-27)

The first version for everybody.

- **A round.** You ask for something. AI agents each write an idea, argue against each other's, improve them and grade them
  without knowing whose they are. You say Yes or No before you see a grade.
- **Six AIs to connect**: Ollama on your own computer, Claude through your own Claude Code (on your plan or an API key), Groq, Gemini,
  OpenRouter and NVIDIA. A practice AI shows how it goes with nothing connected.
- **Two grades for an idea**, how original and how useful, never one. Every reason is there to read, with who gave it.
- **Saved ideas are tried on real people**: what to do first, how many yeses mean build it, how few mean drop it, and a count that
  says when it's sure.
- **A town in 3D** that grows with what you do. Its scooters are requests to the AIs.
- **Usage**: what each AI was asked, what is left, and limits you can set.
- **A download for Windows** that needs nothing else, updates itself and can go back. macOS and Linux run it from the source.
- **A page for your phone** over your own Tailscale. Tried on Apple's simulated iPhone, not yet on a real one.
