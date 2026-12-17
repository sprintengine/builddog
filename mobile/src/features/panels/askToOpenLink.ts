import { Alert, Linking } from "react-native";

import { copy } from "../../../../src/shared/copy";

// How an extension on a paired desktop opens a web address on the phone: a
// link in a surface panel, or a door's `links.open`. The person is asked
// first, and "Always allow" keeps the answer for that extension and that host
// while the app runs. A mail address opens in the mail app without a question.

/** The hosts that a person allowed an extension to open without asking, for as long as the app runs. */
const allowedHosts = new Map<string, Set<string>>();

export type LinkAsker = {
  deviceId: string;
  extensionId: string;
  /** The name that the question gives the extension. */
  extensionName: string;
};

/** Open `url` in the system's browser once the person agreed. Answers whether it opened. */
export function askToOpenLink(asker: LinkAsker, given: string): Promise<boolean> {
  if (/^mailto:/iu.test(given)) return Linking.openURL(given).then(() => true, () => false);
  let host: string;
  let url: string;
  try {
    const target = new URL(given);
    if (target.protocol !== "https:" && target.protocol !== "http:") return Promise.resolve(false);
    host = target.host;
    // The address as this parser read it is what is shown and opened, so the
    // system's own parser cannot find another host in the given text.
    url = target.href;
  } catch {
    return Promise.resolve(false);
  }
  const open = () => Linking.openURL(url).then(() => true, () => false);
  const key = `${asker.deviceId}\u0000${asker.extensionId}`;
  if (allowedHosts.get(key)?.has(host)) return open();
  const words = copy.extensions.extensionOpener;
  return new Promise((resolve) => {
    Alert.alert(
      words.wantsToOpen(asker.extensionName, host),
      url.length > 300 ? `${url.slice(0, 300)}…` : url,
      [
        { text: words.cancel, style: "cancel", onPress: () => resolve(false) },
        {
          text: words.alwaysAllow(host),
          onPress: () => {
            let hosts = allowedHosts.get(key);
            if (!hosts) allowedHosts.set(key, (hosts = new Set()));
            hosts.add(host);
            void open().then(resolve);
          },
        },
        { text: words.open, onPress: () => void open().then(resolve) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
