// Release notes shown in the "What's new" window. Add a new entry at the TOP for every release,
// using the same version as package.json / tauri.conf.json.
// The biggest news of a release, shown as cards above the lists. `icon` picks one of the pictures in
// components/ReleaseNotes.vue.
export interface Highlight {
  icon: "building" | "image" | "key" | "users";
  title: string;
  text: string;
}

export interface Release {
  version: string;
  date: string; // YYYY-MM-DD
  highlights?: Highlight[];
  added?: string[];
  changed?: string[];
  fixed?: string[];
}

export const SIGNATURE = "Regards, [SE/DEV] Vince";

export const CHANGELOG: Release[] = [
  {
    version: "0.1.21",
    date: "2026-12-18",
    highlights: [
      { icon: "building", title: "Organizations", text: "Every company has its own people, groups and chats." },
      { icon: "image", title: "Your logo at the top", text: "Added by your creator, in the middle of the top bar." },
      { icon: "key", title: "Join with a code", text: "New people join with a code and choose their own password." },
      { icon: "users", title: "Add many people at once", text: "From a list, a pasted column or an Excel file." },
    ],
    added: [
      "The message at the top can be closed with the x. A small megaphone button brings it back, and a new message always shows",
      "Shout support: write to the developer from inside the app",
      "\"Remember me\" on the sign-in page keeps your sign-in on this computer",
    ],
    changed: [
      "Chats, people and groups update the moment something changes, with no refresh needed",
      "Pages stay as you left them: coming back to a list, a search or a scroll position no longer reloads it",
      "Redesigned Manage pages, with the tabs now reading People and Manage",
      "A person who is removed disappears from your chats at once",
    ],
    fixed: [
      "Adding people no longer warns \"Already in this organization\" while their accounts are being made, and the role menus no longer touch each other",
      "\"Remember me\" keeps the whole email or username you signed in with",
      "There is room below the newest message when you read a chat history",
    ],
  },
  {
    version: "0.1.20",
    date: "2026-12-15",
    added: [
      "Paste a screenshot into a chat with Ctrl+V: check the preview, then press Enter to send it",
      "Add a message to a photo or screenshot, and both arrive together",
      "Suggest a feature with the light bulb button at the top",
      "A full-size sign-in page, with a warning when Caps Lock is on",
    ],
    changed: [
      "A new installer: later updates install by themselves, with no administrator password",
      "Messages can be up to 250 characters (links still up to 500)",
      "A clearer megaphone on the welcome screen, empty chats and the message at the top",
      "The app opens once, at one size, straight to the right screen, and signing in or out glides between the two",
      "Receivers use the same size of window as everyone else",
      "A tidier search box everywhere",
      "A quiet pattern behind your conversations and on the sign-in page",
      "Shout has its own logo: a new app icon, a new megaphone and a new start-up screen",
      "A calmer look: a quiet top bar, green for what you can act on, and a neutral dark mode with yellow highlights and bubbles",
    ],
    fixed: [
      "A photo now reaches the person you picked it for, even if you open another chat while it uploads",
      "A sent photo no longer shows twice for a few seconds, and its time has room below it",
      "The message at the top of the app sits in the middle of the window",
      "Chat bubbles no longer crowd the edges of the window, and names have room below them",
    ],
  },
  {
    version: "0.1.19",
    date: "2026-12-14",
    added: [
      "Light and dark mode: it follows Windows until you switch it with the sun or moon button at the top",
      "Resize or maximise the app, and drag the edge of the chat list to make it wider or narrower",
      "With no connection, the app still opens with your saved chats and tells you it cannot reach the server",
      "Receivers now see the message shown at the top of the app",
      "Press Esc to close pop-ups, panels and menus",
      "Click a person's name at the top of a chat to see their profile",
      "Chats are listed as Groups and People, and each section can be folded away",
    ],
    changed: [
      "The app is now simply called Shout",
      "Updates wait while a shout is open or you are typing, and are picked up after the PC wakes or reconnects",
      "A new look: larger text and buttons, the same sizes on every screen, and clearer tabs",
      "The incoming shout pop-up is larger and easier to read",
      "Sign-in has a button to show your password, and says plainly what went wrong",
      "Chat previews say Photo or GIF, ticks show only on your own shouts, and dates read like Dec 4",
      "The message at the top of the app is easier to spot and opens in full when clicked, and the refresh button shows a tick when it is done",
      "Admins: the side menu starts as icons (open it with the button at the bottom), ticking group members responds instantly, your own role is protected, and group names can be up to 30 characters",
    ],
    fixed: [
      "Seasonal themes show their header colours",
      "Table headings keep their line when you scroll",
      "Names and messages with ñ, accents or emoji show correctly again",
      "A profile photo that cannot be loaded now shows the person's initials",
      "Incoming shouts open straight away, and double-clicking Acknowledged no longer skips the next one",
      "A shout acknowledged on one computer stops popping up on your others",
      "A server or connection hiccup no longer locks the app for minutes or signs you out",
      "Chats stay on the newest message, also after more than 30 messages or switching tabs",
      "Typed text stays in its own chat, and comes back if sending fails",
      "Senders now see group shouts that were sent to them",
      "Load earlier messages keeps working in busy accounts",
      "Deleted quick shouts stay deleted",
      "What's new no longer opens inside the small sign-in window",
    ],
  },
  {
    version: "0.1.17",
    date: "2026-11-27",
    added: [
      "Links can be pasted and sent in full (up to 500 characters); normal messages stay at 100",
      "Chats show the latest 30 messages, with a Load earlier messages button for older ones",
    ],
    changed: [
      "Much lighter on the server: no background polling, and only changes are fetched when you return to the app",
      "The audit log is now for developers only",
    ],
  },
  {
    version: "0.1.16",
    date: "2026-11-27",
    changed: [
      "Moved to a new server. You will be signed out once: sign in again with your usual email and password",
      "Profile photos need to be uploaded again",
    ],
  },
  {
    version: "0.1.15",
    date: "2026-11-27",
    changed: [
      "Fewer background requests: your profile is only reloaded when the signed-in user changes",
    ],
  },
  {
    version: "0.1.14",
    date: "2026-11-27",
    fixed: [
      "Live connection no longer retries every second when the server is unavailable",
    ],
  },
  {
    version: "0.1.13",
    date: "2026-11-27",
    changed: [
      "Much lighter on the server: background refreshes are slower and pause while the window is hidden",
      "The app now backs off instead of retrying constantly when the server is unavailable",
    ],
  },
  {
    version: "0.1.12",
    date: "2026-11-18",
    changed: [
      "Updates install silently in the background after refresh; no need to open the app from the tray",
    ],
  },
  {
    version: "0.1.10",
    date: "2026-11-18",
    fixed: [
      "GIF search now works in the release build",
    ],
  },
  {
    version: "0.1.9",
    date: "2026-11-18",
    added: [
      "Full conversation threads showing both sent and received messages",
      "Quick 'Reply' button added next to the 'Acknowledge' button on shout popup window",
      "Interactive group member panel (click the header to view online/offline members)",
      "Photo support: You can now send photos in conversations",
      "Group customization: Set group profile pictures",
      "Complete emoji selection menu",
    ],
    changed: [
      "Overhauled update/refresh button auto-update logic",
      "Streamlined read receipts: Removed 'acknowledged' chat bubbles in favor of double-checkmarks",
      "Shout popup message font size adjustment",
      "Improved Emoji/GIF panel legibility and added in and out animations",
      "Implemented rate-limiting/spam prevention for Quick Shouts",
      "Added 100 max character limits across text inputs",
    ],
    fixed: [
      "GIFs displaying as raw text links to receivers instead of animating",
      "GIF sizing and scaling issues in chat",
    ],
  },
  {
    version: "0.1.8",
    date: "2026-11-13",
    changed: ["Refreshed views and smoother UI/UX"],
    fixed: ["Receiver improvements and general reliability fixes"],
  },
  {
    version: "0.1.7",
    date: "2026-11-13",
    added: [
      "Emoji and GIF's",
      "Everyone can send a shout now. Group shouts are still admin-only",
      "You'll stay signed in until you choose to sign out",
      "Your shouts now re-shouts itself every 5 seconds unless acknowleged",
      "This What's new window, so you always know what changed",
    ],
    changed: ["A fresher, smoother look and feel throughout the app"],
    fixed: ["Squashed a bunch of bugs to make everything run more reliably"],
  },
];

const SEEN_KEY = "oas-changelog-seen"; // deliberately outside the cache prefix so sign-out keeps it

export function hasUnseenRelease(version: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== version;
  } catch {
    return false;
  }
}

export function markReleaseSeen(version: string) {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {
    /* storage unavailable: the window may show again next launch */
  }
}