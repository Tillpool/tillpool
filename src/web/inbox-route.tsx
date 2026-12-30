import type { ComponentProps } from "react";
import { deferredPage } from "./deferred-page.js";
import { InboxPage } from "./inbox.js";

const SecretaryMessages = deferredPage(() =>
  import("./secretary-messages.js").then((module) => module.SecretaryMessages),
);
const SecretaryPanel = deferredPage(() =>
  import("./secretary.js").then((module) => module.SecretaryPanel),
);
const SecretaryInstructions = deferredPage(
  () => import("./secretary-instructions.js").then((module) => module.SecretaryInstructions),
  "section",
);

export function InboxRoutePage(
  props: Omit<
    ComponentProps<typeof InboxPage>,
    "SecretaryMessagesComponent" | "SecretaryPanelComponent" | "SecretaryInstructionsComponent"
  >,
) {
  return (
    <InboxPage
      {...props}
      SecretaryMessagesComponent={SecretaryMessages}
      SecretaryPanelComponent={SecretaryPanel}
      SecretaryInstructionsComponent={SecretaryInstructions}
    />
  );
}
