# Privacy Policy

Effective {{effective-date}}

Conclave is a video meeting app for the web, iPhone, iPad and Android. ACM-VIT runs the official Conclave service. This policy explains what information we handle when you use the service ACM-VIT runs.

## The short version

- We do not record your meetings, sell your information or show ads.
- Meetings are not end-to-end encrypted. Your audio, video, screen share and chat pass through our server, so our server could technically read them.
- Other people in a meeting see your name, not your email address.
- Live notes and other AI features send speech, text or photos to outside AI companies. When a feature runs on a key Conclave provides, the AI company may choose to train its models on what it receives.
- You can delete your account at any time. Deleting it removes your scheduled meetings, webinars, booking pages, bookings, calendar connection, meeting code record and copied voice where we can find it. Backups, server logs, reports and copies other people saved still stay.
- Conclave is open source under the MIT License. This policy covers only the service ACM-VIT runs.

## Open source and what this policy covers

Conclave is open source under the MIT License, Copyright (c) 2026 ACM-VIT, at [github.com/ACM-VIT/conclave](https://github.com/ACM-VIT/conclave). Anyone may use it, change it freely and deploy it on any infrastructure.

This policy covers only the service ACM-VIT runs. When someone else hosts or runs Conclave, that person is responsible for it, and their own privacy policy and terms apply.

## Information we handle

**Signing in.** When you sign in with Google or Apple, that service gives us your name, your email address and an account ID. The website may also offer other sign-in services. We do not keep a central list of accounts. Your sign-in stays in an encrypted cookie on your device for up to 365 days.

**Joining as a guest.** You do not need to give an email address. We use the name you type and a guest cookie that lasts 30 days.

**Audio, video and screen sharing.** Your sound, video and screen share pass through our server to the other people in your meeting. They are encrypted on the way to and from our server, but they are not end-to-end encrypted. That means our server could technically listen to or read them. Conclave has no recording feature, though other people in the meeting can record their own screens.

**Chat and photos.** Messages and photos pass through our server. While a meeting is open, our server keeps the last 100 public messages so people who join later can see them. Private messages are not shown to people who join later. For reports, our server also remembers the last 500 messages, including private ones, and who was in the meeting. It forgets them when the meeting closes.

**Scheduled meetings, webinars and bookings.** When you schedule a meeting or webinar, or set up a booking page, we store the title, the time, and the names and email addresses of the host and invited guests. When someone books a time with you, we also store their note and time zone, and the host can see them.

**Google Calendar.** When you connect Google Calendar, we check when you are busy, and we create, change and delete calendar events for your Conclave bookings.

**On your device.** The app keeps your settings and a list of up to 20 recent meetings. The website also keeps a random ID in a cookie for up to a year after your last visit. We use it to count errors and call problems.

## Who can see what

**Other people in the meeting.** Everyone in a meeting sees your name, along with whatever you say, show on screen or write in public chat. When you sign in, your email address is not sent to other people's devices. Other people see a name.

**Shared browser.** A host can open a shared browser that runs on our server or at Cloudflare. Everyone in the meeting can see it. Do not type passwords or other private details into it.

**People who run Conclave.** The people who run Conclave can open a live control page for an open meeting. There they can read the public chat and live notes, mute or remove people, and end the meeting. They cannot read private messages on that page.

## Live notes

Live notes turn speech into captions, notes and meeting minutes. Anyone in a meeting can turn them on.

While live notes are on, the audio of everyone who speaks travels from our server through Cloudflare to **OpenAI** or **Sarvam** to make captions. The written text, with the speakers' names, can then go to **OpenAI** or **Anthropic** to write minutes and answer questions.

Conclave shows a notice when live notes are on and names every AI company getting speech or text. If you do not want your speech sent, stay muted or leave the meeting.

**How long we keep live notes.** When someone stops live notes, we delete the text from our server at once. If nobody stops them, live notes text is always gone about 6 hours after the meeting goes quiet. People in the meeting can save their own copy before that, and we cannot delete copies saved on other people's devices. In the phone apps, the notes stay on screen after they stop. People can still save them until they leave the meeting or new notes start.

## Conclave AI and other AI features

**Conclave AI.** When someone asks Conclave AI a question, we send the question, up to 40 recent public chat messages, and the live notes (if they are on) to **OpenAI** or **Anthropic**. Only public chat goes to Conclave AI with a question, never private messages. Everyone in the meeting can see the answer. Conclave AI can also search the web. If a host asks it to use the shared browser, what is on that page goes to the same company. If you ask it to report a problem and approve the text, it posts that text and your name on GitHub, where anyone may be able to read it.

**AI voice helper.** A host using the website can add an AI voice helper to the meeting. While it is there, the speech of whoever is talking, the names of the people in the meeting, recent public chat and live notes go to **OpenAI**.

**Photo checks.** We may send photos you post in chat to **OpenAI** to check that they are safe. Not every photo is checked.

**Games.** A topic typed for a game goes to **OpenAI** or **Anthropic** to write questions. In some games, typed answers go to **Cloudflare**, **OpenAI** or **TypeSafe** to be judged. The same company may check the questions AI wrote.

**Your copied voice.** If you choose to make a copy of your voice on the website, your voice sample and the text you ask it to read aloud go to **ElevenLabs**. The copy stays at ElevenLabs until it is deleted. You can delete it in the browser where you made it by opening device settings, going to Voice messages, and choosing **Delete my voice**. Deleting your Conclave account also removes it where we can find it.

## AI keys, model training and hosting Conclave yourself

AI features, including live notes, can run on keys Conclave provides or on keys a person in the meeting (often the host) adds.

**When a feature runs on a key Conclave provides.** The AI company may choose to use what it receives to train its models, and we do not control that.

**When you use your own keys.** People can add their own keys in the Room AI settings on the website, or when they start live notes or the AI voice helper. Our server forgets your key soon after the meeting closes, if not before. On the website, your browser can also keep a voice helper key until you close the tab. With your own key, your agreement with that AI company decides how it handles your data, including how long it keeps it and whether it trains on it. If someone else in the meeting supplied the key, their agreement applies instead, and we do not control what they can see in their AI account or what the AI company does with your speech or text. The live notes notice names the AI company, not whose key is used, so ask the person who turned on live notes if you want to know.

**Hosting Conclave yourself.** Better still, you can host Conclave yourself on your own infrastructure. Keep in mind that self-hosted Conclave still sends data to an AI company if it is set up to use one.

## Companies that receive information

| Company | What it gets | When |
| --- | --- | --- |
| Google | Your sign-in details | You sign in with Google |
| Google | Your busy times and booking events | You connect Google Calendar |
| Google | Your IP address | Your device sets up a call, on some networks |
| Apple | Your sign-in details | You sign in with Apple |
| Cloudflare | Web traffic, live notes audio and text, scheduling and report emails, some calls, some game answers and questions, and (when used) the shared browser | You use Conclave |
| OpenAI | Speech, text and photos, as described above | An AI feature uses OpenAI |
| Anthropic | Text, as described above | An AI feature uses Anthropic |
| Sarvam | Speech | Live notes use Sarvam |
| TypeSafe | Typed game answers and game questions | A game uses TypeSafe |
| ElevenLabs | Your voice sample and text to read aloud | You use a copied voice |
| Klipy | Your search words, and your IP address when a GIF loads | You search for or see a GIF |
| YouTube | Your search words, and what the video player collects | You search for or watch a video |
| GitHub | The text you approve and your name | You ask Conclave AI to report a problem |
| PostHog | Errors, call quality and your ratings, with a random ID | You use the website |
| PostHog | Game activity and server errors, with scrambled IDs | You play a game, or our server has an error |
| Microsoft Azure | Everything our call server and backups handle | You use Conclave |

What we send to PostHog from the website does not include your name, email address, meeting code or messages.

When someone posts a link in chat, our server opens the page to make a preview. Our server also gets the pictures, so the other website does not see your IP address. For a YouTube link, the picture loads from YouTube, which can see it.

We may also share information when the law requires it, or when it is needed to protect someone from harm.

These companies may handle information outside your country. Each has its own privacy policy.

## Google and YouTube

Conclave uses YouTube API Services to find and play videos. The [Google Privacy Policy](https://policies.google.com/privacy) applies to them. You can remove Conclave's access to your Google account at any time in your [Google security settings](https://security.google.com/settings/security/permissions).

Conclave's use of information received from Google APIs follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Reports

When you report a person or a message during a meeting, the Conclave developers receive an email at conclave@acmvit.in. It includes the time, the meeting code, the names and account details of both people (which can include an ID and, for signed-in people, an email address), whether each person is a guest, the reason you chose and anything you add. If you report a message, we also get when it was sent, who it was sent to, and its text or the kind of attachment (not the image itself).

We do not tell the person you reported or anyone else in the meeting. We look at reports within 24 hours.

## How long we keep information

| Information | How long |
| --- | --- |
| Sound and video | Not kept |
| Chat messages and photos | Until the meeting closes, usually a few minutes after the last person leaves |
| Live notes | Deleted at once when someone stops them, or about 6 hours after the meeting goes quiet |
| Email address linked to a meeting code you own | About 90 days after the code was last used, or until you delete your account |
| Scheduled meetings, webinars, booking pages, bookings and calendar connection | Until you delete them or delete your account (past meetings are not deleted automatically) |
| Your copied voice at ElevenLabs | Until you delete it in Voice messages settings, or until you delete your account (where we can find it) |
| Reports and support emails | 1 year |
| Server logs, which can include names and email addresses | 30 days |
| Backups, encrypted | Up to about 13 months |

## Your choices and deleting your account

- **Join as a guest** if you do not want to sign in. Some meetings do not let guests in.
- **Disconnect Google Calendar** on the Schedule page. This deletes the access keys we hold. To end access at Google too, remove Conclave in your Google security settings.
- **Delete your account.** In the app, go to **Home**, then **Account**, then **Delete Account**. On the web, go to [conclave.acmvit.in/delete-account](https://conclave.acmvit.in/delete-account). Deleting your account works at any time. It removes your scheduled meetings, webinars, booking pages, bookings, Google Calendar connection, the record of meeting codes you own, and your copied voice where we can find it.
- **Ask us.** Email conclave@acmvit.in to ask to see, correct or delete information we hold about you. We answer within 30 days.

**What stays after you delete your account.** Some copies cannot be removed right away or sit outside our control:

- Encrypted backups stay until they run out (up to about 13 months).
- Server logs stay for 30 days.
- Reports and support emails stay for 1 year.
- Meetings other people host keep your name and email address if they invited you. Email us if you want those removed.
- Past bookings stay in Google Calendar, yours and the other person's.
- A meeting you are in goes on until people leave.
- Copies other people saved from a meeting (such as screenshots, screen recordings, chat copies or saved live notes) stay on their devices.
- Sign-in cookies on your other devices stay until you sign out on each device, and local settings and recent meetings stay on your device until you clear website data or remove the app.
- To end sign-in access at Google too, remove Conclave in your Google account settings. We end it at Apple for you, and tell you if we could not.
- If you made a copied voice in another browser and we could not find it, delete it in that browser's Voice messages settings or email us.

## Children

Conclave is for people aged 13 and over. If you think a child under 13 has used Conclave, email conclave@acmvit.in and we will delete the information we hold about them.

## Changes

When we change this policy, we will update this page and the date at the top.

## Contact

ACM-VIT
VIT University, Vellore, Tamil Nadu 632014, India
conclave@acmvit.in (read by the Conclave developers)
