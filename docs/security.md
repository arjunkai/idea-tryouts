# What is protected, and how

To report something, see [SECURITY.md](../SECURITY.md).

Idea Tryouts runs on your computer. Its server answers only that computer (127.0.0.1) and has no login. It has
to stay that way: whoever can reach it can read your whole town, private questions included.

## What leaves your computer

| To whom | What | When |
|---|---|---|
| An AI you connected | Your question, the kind of ideas you picked, the lines about yourself if you use them, the ideas it argues against or grades, the titles of up to 30 of your latest ideas, and the notes your agents keep | In a round, and when you ask for a check |
| Anthropic, through Claude Code | The same, and what Claude Code adds by itself, your account's e-mail address included | When Claude takes part |
| GitHub | The name and version of the app | When the app starts and once a day while it is open, unless you switch it off |
| Google | The one sentence that says what the idea is, without its price | When you press "Search the web" on an idea's page. Ideas from a private round don't have it |
| webrobots.io and its storage at Amazon (Kickstarter's launches), hn.algolia.com (Show HN), yc-oss.github.io (Y Combinator's companies) | A request for past launches, nothing of yours | When you build a test set in the Grader lab |

With Ollama alone, nothing you write leaves the computer. There is no account, no statistics and no crash report.

## Who could attack

1. **A web page you have open** could try to talk to the app behind your back.
2. **Text from an AI or a downloaded file** could try to give orders, or to be run.
3. **Another program on your computer.** It can read the folder `data` anyway, so the app can't keep it out.

## What stops them

- **Address and origin.** Every request, the live connection included, must name this computer as its host. Where a browser says which page
  a request comes from, it must be the app's own. A foreign page, a renamed address (DNS rebinding) and a request the browser marks as cross-site get a 403.
- **The pages** may load and reach only the app itself (Content Security Policy). No text from an AI is ever put in as
  HTML. The built pages are served from a list made at the start, so no request can name another file.
- **Requests** are checked field by field, with limits on length and number. Ids that name parts of JavaScript itself
  (`__proto__`) are refused.
- **Claude Code** is started without a shell, in an empty folder, with no tools, no plugins and no slash commands. So an idea
  that says "delete the files" has nothing to do it with. It gets a short list of settings from your computer and none of your keys. Only if
  you chose to pay with an API key does it get that one key, and then it is started so that nothing goes over your plan.
- **Your keys** are in `.env` in the app's folder, as plain text, as is usual for programs like this. The pages are told whether a key is there and its last few signs, never the key.
  If a provider repeats a key in an error, it is taken out before anything is written down.
- **Every address of an outside AI** is https and written in the config that comes with the app. Ollama is asked on this computer.
- **Downloads for the Grader lab** come from the places named above only. The two big files, Kickstarter's and Y Combinator's, have a limit on their size.
- **The event log** has your questions, ideas and grades, and for every request which AI was asked, how long it took and what it cost. It has no keys.
  Beside it, the last 2,000 requests are kept word for word with their answers, so that you can read what was asked. Settings, Privacy forgets them.

On Windows the app's window is drawn by Edge, or by Chrome where there is no Edge, with a folder of its own and no account in it: nothing of your own
browsing is synced into it.

On Windows the app starts small programs of the system: for a message when it can't start, for its window and its icon in the taskbar,
for the Start menu when you press Add or Remove, to see which graphics card and power supply there is, to keep the computer awake during a
round (you can switch that off), and to read from Windows' own log why it went to sleep. No text from an AI or a web page goes into them.

On a Mac the app in Applications is a window made with macOS's own web view. It starts the Node that comes with it, shows only the page from this computer, and
hands every other link to your browser. macOS puts a mark on files from the web and asks about them. The app takes that mark off its own program in your
Library: you let the app through once, and that counts for its parts. It does the same with an update, after the checksum below has been held against GitHub's.
During a round it starts macOS's own `caffeinate`, which keeps a Mac awake while it is plugged in and ends with the round.

## The phone

Off until you switch it on. Then a second small server listens, also on 127.0.0.1, and you point
Tailscale's Serve at it by hand. No port is opened to a network.

- Every request must come over your own `.ts.net` address, over https, and not through its public
  Funnel. All but the page itself and pairing also needs a paired phone. Once one is paired, only the Tailscale account it was paired with gets
  in; before that, anybody you let into your private network could see the page that asks for the eight letters.
- **Pairing** takes eight letters, good for five minutes, five tries and one phone. The phone then holds a random token its scripts
  can't read; here only its hash is kept. It ends after a month unused, and Remove ends it at once.
- **It can** read a round's ideas and your saved ones, say yes or no, write a note, count a test's answers and stop a round. **It can't** start a round, ask an AI,
  see a grade that is still hidden from you, or reach keys, settings or staff: those addresses don't exist there.
- Whoever holds the unlocked phone can do the same, until you press Remove.

It hasn't been tried on a real Tailscale yet.

## New versions

The app takes only a zip from this repository's newest release whose size and SHA-256 are the ones GitHub lists for it, and nothing before
you press the button. It unpacks beside the old one, tries the new one, copies your town, and swaps the two. A zip with a path that
leads out of its folder is refused.

**What stays:** the files aren't signed by a known maker. Whoever could publish a release here could run their code on your computer after your press.

## Try it yourself

With `npm run dev:mock` running:

```
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: evil.example:8787' http://127.0.0.1:8787/api/state         # 403
curl -s -o /dev/null -w '%{http_code}\n' -H 'Origin: https://evil.example' http://127.0.0.1:5173/api/state   # 403
curl -s -o /dev/null -w '%{http_code}\n' -H 'Sec-Fetch-Site: cross-site' http://127.0.0.1:8787/api/state      # 403
npm audit
```
