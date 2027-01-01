import "./nojit";
// The old heading face, kept for one thing: the words painted on the 3D town's roofs and hill,
// which are part of the model and do not change with the interface (decision 168). The browser
// fetches the file only when the town asks for it.
import "@fontsource/fredoka/latin-600.css";
import "./fonts.css";
import "./styles.css";
import { StrictMode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { stayAwake } from "./awake";
import { AppNet } from "./components/broke";
import { TownKeeper } from "./keeptown";
import { keepFocus } from "./keptfocus";
import { quietLinks } from "./quietlinks";
import { startStallLog } from "./stalls";
import { world } from "./store";

// The built app writes down what holds its page up (stalls.ts); a development page does when
// `stalls.log` is set to 1 in localStorage.
function stallLogWanted(): boolean {
  if (import.meta.env.PROD) return true;
  try {
    return localStorage.getItem("stalls.log") === "1";
  } catch {
    return false;
  }
}
// The keyboard's place is kept when the control that had it goes or is switched off (keptfocus.ts).
keepFocus();
// No "127.0.0.1:8787" in the corner while the mouse is on a link (quietlinks.ts).
quietLinks();
// A hidden window keeps its connection and its place: the browser is asked not to freeze it.
stayAwake();
if (stallLogWanted())
  startStallLog({
    dials: () => world.attempt,
    send: (text) => {
      void fetch("/api/page/note", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        keepalive: true,
      }).catch(() => undefined);
    },
  });

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <AppNet>
        <App />
      </AppNet>
      <TownKeeper portal={createPortal} />
    </StrictMode>,
  );
}
