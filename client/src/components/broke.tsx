import { Component, type ReactNode } from "react";
import { S } from "../strings";
import { Page } from "./kit";

/**
 * The net under the whole app. A page that breaks says so itself (`PageSlot`); what breaks in the menu, in a box, or while a
 * page is being left has nothing over it, and left a black window (2026-12-27).
 */
export class AppNet extends Component<{ children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError(): { broke: boolean } {
    return { broke: true };
  }
  override render(): ReactNode {
    if (!this.state.broke) return this.props.children;
    return (
      <Page>
        <p role="alert">{S.errors.appBroke}</p>
        <p className="after">
          <button
            type="button"
            className="btn gold"
            onClick={() => {
              // Not to the page it broke on, or it may break again.
              window.location.hash = "#/round";
              window.location.reload();
            }}
          >
            {S.buttons.openAgain}
          </button>
        </p>
      </Page>
    );
  }
}
