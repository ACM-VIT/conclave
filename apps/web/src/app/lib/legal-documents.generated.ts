import type { LegalDocument } from "./legal-document";

export const LEGAL_DOCUMENTS = {
  "privacy": {
    "title": "Privacy Policy",
    "blocks": [
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Effective 30 December 2026"
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave is a video meeting app for the web, iPhone, iPad and Android. ACM-VIT runs the official Conclave service. This policy explains what information we handle when you use the service ACM-VIT runs."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "the-short-version",
        "text": "The short version"
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "We do not record your meetings, sell your information or show ads."
            }
          ],
          [
            {
              "text": "Meetings are not end-to-end encrypted. Your audio, video, screen share and chat pass through our server, so our server could technically read them."
            }
          ],
          [
            {
              "text": "Other people in a meeting see your name, not your email address."
            }
          ],
          [
            {
              "text": "Live notes and other AI features send speech, text or photos to outside AI companies. When a feature runs on a key Conclave provides, the AI company may choose to train its models on what it receives."
            }
          ],
          [
            {
              "text": "You can delete your account at any time. Deleting it removes your scheduled meetings, webinars, booking pages, bookings, calendar connection, meeting code record and copied voice where we can find it. Backups, server logs, reports and copies other people saved still stay."
            }
          ],
          [
            {
              "text": "Conclave is open source under the MIT License. This policy covers only the service ACM-VIT runs."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "open-source-and-what-this-policy-covers",
        "text": "Open source and what this policy covers"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave is open source under the MIT License, Copyright (c) 2026 ACM-VIT, at "
            },
            {
              "href": "https://github.com/ACM-VIT/conclave",
              "text": "github.com/ACM-VIT/conclave"
            },
            {
              "text": ". Anyone may use it, change it freely and deploy it on any infrastructure."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "This policy covers only the service ACM-VIT runs. When someone else hosts or runs Conclave, that person is responsible for it, and their own privacy policy and terms apply."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "information-we-handle",
        "text": "Information we handle"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Signing in."
            },
            {
              "text": " When you sign in with Google or Apple, that service gives us your name, your email address and an account ID. The website may also offer other sign-in services. We do not keep a central list of accounts. Your sign-in stays in an encrypted cookie on your device for up to 365 days."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Joining as a guest."
            },
            {
              "text": " You do not need to give an email address. We use the name you type and a guest cookie that lasts 30 days."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Audio, video and screen sharing."
            },
            {
              "text": " Your sound, video and screen share pass through our server to the other people in your meeting. They are encrypted on the way to and from our server, but they are not end-to-end encrypted. That means our server could technically listen to or read them. Conclave has no recording feature, though other people in the meeting can record their own screens."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Chat and photos."
            },
            {
              "text": " Messages and photos pass through our server. While a meeting is open, our server keeps the last 100 public messages so people who join later can see them. Private messages are not shown to people who join later. For reports, our server also remembers the last 500 messages, including private ones, and who was in the meeting. It forgets them when the meeting closes."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Scheduled meetings, webinars and bookings."
            },
            {
              "text": " When you schedule a meeting or webinar, or set up a booking page, we store the title, the time, and the names and email addresses of the host and invited guests. When someone books a time with you, we also store their note and time zone, and the host can see them."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Google Calendar."
            },
            {
              "text": " When you connect Google Calendar, we check when you are busy, and we create, change and delete calendar events for your Conclave bookings."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "On your device."
            },
            {
              "text": " The app keeps your settings and a list of up to 20 recent meetings. The website also keeps a random ID in a cookie for up to a year after your last visit. We use it to count errors and call problems."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "who-can-see-what",
        "text": "Who can see what"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Other people in the meeting."
            },
            {
              "text": " Everyone in a meeting sees your name, along with whatever you say, show on screen or write in public chat. When you sign in, your email address is not sent to other people's devices. Other people see a name."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Shared browser."
            },
            {
              "text": " A host can open a shared browser that runs on our server or at Cloudflare. Everyone in the meeting can see it. Do not type passwords or other private details into it."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "People who run Conclave."
            },
            {
              "text": " The people who run Conclave can open a live control page for an open meeting. There they can read the public chat and live notes, mute or remove people, and end the meeting. They cannot read private messages on that page."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "live-notes",
        "text": "Live notes"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Live notes turn speech into captions, notes and meeting minutes. Anyone in a meeting can turn them on."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "While live notes are on, the audio of everyone who speaks travels from our server through Cloudflare to "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": " or "
            },
            {
              "bold": true,
              "text": "Sarvam"
            },
            {
              "text": " to make captions. The written text, with the speakers' names, can then go to "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": " or "
            },
            {
              "bold": true,
              "text": "Anthropic"
            },
            {
              "text": " to write minutes and answer questions."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave shows a notice when live notes are on and names every AI company getting speech or text. If you do not want your speech sent, stay muted or leave the meeting."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "How long we keep live notes."
            },
            {
              "text": " When someone stops live notes, we delete the text from our server at once. If nobody stops them, live notes text is always gone about 6 hours after the meeting goes quiet. People in the meeting can save their own copy before that, and we cannot delete copies saved on other people's devices. In the phone apps, the notes stay on screen after they stop. People can still save them until they leave the meeting or new notes start."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "conclave-ai-and-other-ai-features",
        "text": "Conclave AI and other AI features"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Conclave AI."
            },
            {
              "text": " When someone asks Conclave AI a question, we send the question, up to 40 recent public chat messages, and the live notes (if they are on) to "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": " or "
            },
            {
              "bold": true,
              "text": "Anthropic"
            },
            {
              "text": ". Only public chat goes to Conclave AI with a question, never private messages. Everyone in the meeting can see the answer. Conclave AI can also search the web. If a host asks it to use the shared browser, what is on that page goes to the same company. If you ask it to report a problem and approve the text, it posts that text and your name on GitHub, where anyone may be able to read it."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "AI voice helper."
            },
            {
              "text": " A host using the website can add an AI voice helper to the meeting. While it is there, the speech of whoever is talking, the names of the people in the meeting, recent public chat and live notes go to "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Photo checks."
            },
            {
              "text": " We may send photos you post in chat to "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": " to check that they are safe. Not every photo is checked."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Games."
            },
            {
              "text": " A topic typed for a game goes to "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": " or "
            },
            {
              "bold": true,
              "text": "Anthropic"
            },
            {
              "text": " to write questions. In some games, typed answers go to "
            },
            {
              "bold": true,
              "text": "Cloudflare"
            },
            {
              "text": ", "
            },
            {
              "bold": true,
              "text": "OpenAI"
            },
            {
              "text": " or "
            },
            {
              "bold": true,
              "text": "TypeSafe"
            },
            {
              "text": " to be judged. The same company may check the questions AI wrote."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Your copied voice."
            },
            {
              "text": " If you choose to make a copy of your voice on the website, your voice sample and the text you ask it to read aloud go to "
            },
            {
              "bold": true,
              "text": "ElevenLabs"
            },
            {
              "text": ". The copy stays at ElevenLabs until it is deleted. You can delete it in the browser where you made it by opening device settings, going to Voice messages, and choosing "
            },
            {
              "bold": true,
              "text": "Delete my voice"
            },
            {
              "text": ". Deleting your Conclave account also removes it where we can find it."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "ai-keys-model-training-and-hosting-conclave-yourself",
        "text": "AI keys, model training and hosting Conclave yourself"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "AI features, including live notes, can run on keys Conclave provides or on keys a person in the meeting (often the host) adds."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "When a feature runs on a key Conclave provides."
            },
            {
              "text": " The AI company may choose to use what it receives to train its models, and we do not control that."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "When you use your own keys."
            },
            {
              "text": " People can add their own keys in the Room AI settings on the website, or when they start live notes or the AI voice helper. Our server forgets your key soon after the meeting closes, if not before. On the website, your browser can also keep a voice helper key until you close the tab. With your own key, your agreement with that AI company decides how it handles your data, including how long it keeps it and whether it trains on it. If someone else in the meeting supplied the key, their agreement applies instead, and we do not control what they can see in their AI account or what the AI company does with your speech or text. The live notes notice names the AI company, not whose key is used, so ask the person who turned on live notes if you want to know."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Hosting Conclave yourself."
            },
            {
              "text": " Better still, you can host Conclave yourself on your own infrastructure. Keep in mind that self-hosted Conclave still sends data to an AI company if it is set up to use one."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "companies-that-receive-information",
        "text": "Companies that receive information"
      },
      {
        "kind": "table",
        "header": [
          "Company",
          "What it gets",
          "When"
        ],
        "rows": [
          [
            [
              {
                "text": "Google"
              }
            ],
            [
              {
                "text": "Your sign-in details"
              }
            ],
            [
              {
                "text": "You sign in with Google"
              }
            ]
          ],
          [
            [
              {
                "text": "Google"
              }
            ],
            [
              {
                "text": "Your busy times and booking events"
              }
            ],
            [
              {
                "text": "You connect Google Calendar"
              }
            ]
          ],
          [
            [
              {
                "text": "Google"
              }
            ],
            [
              {
                "text": "Your IP address"
              }
            ],
            [
              {
                "text": "Your device sets up a call, on some networks"
              }
            ]
          ],
          [
            [
              {
                "text": "Apple"
              }
            ],
            [
              {
                "text": "Your sign-in details"
              }
            ],
            [
              {
                "text": "You sign in with Apple"
              }
            ]
          ],
          [
            [
              {
                "text": "Cloudflare"
              }
            ],
            [
              {
                "text": "Web traffic, live notes audio and text, scheduling and report emails, some calls, some game answers and questions, and (when used) the shared browser"
              }
            ],
            [
              {
                "text": "You use Conclave"
              }
            ]
          ],
          [
            [
              {
                "text": "OpenAI"
              }
            ],
            [
              {
                "text": "Speech, text and photos, as described above"
              }
            ],
            [
              {
                "text": "An AI feature uses OpenAI"
              }
            ]
          ],
          [
            [
              {
                "text": "Anthropic"
              }
            ],
            [
              {
                "text": "Text, as described above"
              }
            ],
            [
              {
                "text": "An AI feature uses Anthropic"
              }
            ]
          ],
          [
            [
              {
                "text": "Sarvam"
              }
            ],
            [
              {
                "text": "Speech"
              }
            ],
            [
              {
                "text": "Live notes use Sarvam"
              }
            ]
          ],
          [
            [
              {
                "text": "TypeSafe"
              }
            ],
            [
              {
                "text": "Typed game answers and game questions"
              }
            ],
            [
              {
                "text": "A game uses TypeSafe"
              }
            ]
          ],
          [
            [
              {
                "text": "ElevenLabs"
              }
            ],
            [
              {
                "text": "Your voice sample and text to read aloud"
              }
            ],
            [
              {
                "text": "You use a copied voice"
              }
            ]
          ],
          [
            [
              {
                "text": "Klipy"
              }
            ],
            [
              {
                "text": "Your search words, and your IP address when a GIF loads"
              }
            ],
            [
              {
                "text": "You search for or see a GIF"
              }
            ]
          ],
          [
            [
              {
                "text": "YouTube"
              }
            ],
            [
              {
                "text": "Your search words, and what the video player collects"
              }
            ],
            [
              {
                "text": "You search for or watch a video"
              }
            ]
          ],
          [
            [
              {
                "text": "GitHub"
              }
            ],
            [
              {
                "text": "The text you approve and your name"
              }
            ],
            [
              {
                "text": "You ask Conclave AI to report a problem"
              }
            ]
          ],
          [
            [
              {
                "text": "PostHog"
              }
            ],
            [
              {
                "text": "Errors, call quality and your ratings, with a random ID"
              }
            ],
            [
              {
                "text": "You use the website"
              }
            ]
          ],
          [
            [
              {
                "text": "PostHog"
              }
            ],
            [
              {
                "text": "Game activity and server errors, with scrambled IDs"
              }
            ],
            [
              {
                "text": "You play a game, or our server has an error"
              }
            ]
          ],
          [
            [
              {
                "text": "Microsoft Azure"
              }
            ],
            [
              {
                "text": "Everything our call server and backups handle"
              }
            ],
            [
              {
                "text": "You use Conclave"
              }
            ]
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "What we send to PostHog from the website does not include your name, email address, meeting code or messages."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "When someone posts a link in chat, our server opens the page to make a preview. Our server also gets the pictures, so the other website does not see your IP address. For a YouTube link, the picture loads from YouTube, which can see it."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We may also share information when the law requires it, or when it is needed to protect someone from harm."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "These companies may handle information outside your country. Each has its own privacy policy."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "google-and-youtube",
        "text": "Google and YouTube"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave uses YouTube API Services to find and play videos. The "
            },
            {
              "href": "https://policies.google.com/privacy",
              "text": "Google Privacy Policy"
            },
            {
              "text": " applies to them. You can remove Conclave's access to your Google account at any time in your "
            },
            {
              "href": "https://security.google.com/settings/security/permissions",
              "text": "Google security settings"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave's use of information received from Google APIs follows the "
            },
            {
              "href": "https://developers.google.com/terms/api-services-user-data-policy",
              "text": "Google API Services User Data Policy"
            },
            {
              "text": ", including the Limited Use requirements."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "reports",
        "text": "Reports"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "When you report a person or a message during a meeting, the Conclave developers receive an email at "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": ". It includes the time, the meeting code, the names and account details of both people (which can include an ID and, for signed-in people, an email address), whether each person is a guest, the reason you chose and anything you add. If you report a message, we also get when it was sent, who it was sent to, and its text or the kind of attachment (not the image itself)."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We do not tell the person you reported or anyone else in the meeting. We look at reports within 24 hours."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "how-long-we-keep-information",
        "text": "How long we keep information"
      },
      {
        "kind": "table",
        "header": [
          "Information",
          "How long"
        ],
        "rows": [
          [
            [
              {
                "text": "Sound and video"
              }
            ],
            [
              {
                "text": "Not kept"
              }
            ]
          ],
          [
            [
              {
                "text": "Chat messages and photos"
              }
            ],
            [
              {
                "text": "Until the meeting closes, usually a few minutes after the last person leaves"
              }
            ]
          ],
          [
            [
              {
                "text": "Live notes"
              }
            ],
            [
              {
                "text": "Deleted at once when someone stops them, or about 6 hours after the meeting goes quiet"
              }
            ]
          ],
          [
            [
              {
                "text": "Email address linked to a meeting code you own"
              }
            ],
            [
              {
                "text": "About 90 days after the code was last used, or until you delete your account"
              }
            ]
          ],
          [
            [
              {
                "text": "Scheduled meetings, webinars, booking pages, bookings and calendar connection"
              }
            ],
            [
              {
                "text": "Until you delete them or delete your account (past meetings are not deleted automatically)"
              }
            ]
          ],
          [
            [
              {
                "text": "Your copied voice at ElevenLabs"
              }
            ],
            [
              {
                "text": "Until you delete it in Voice messages settings, or until you delete your account (where we can find it)"
              }
            ]
          ],
          [
            [
              {
                "text": "Reports and support emails"
              }
            ],
            [
              {
                "text": "1 year"
              }
            ]
          ],
          [
            [
              {
                "text": "Server logs, which can include names and email addresses"
              }
            ],
            [
              {
                "text": "30 days"
              }
            ]
          ],
          [
            [
              {
                "text": "Backups, encrypted"
              }
            ],
            [
              {
                "text": "Up to about 13 months"
              }
            ]
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "your-choices-and-deleting-your-account",
        "text": "Your choices and deleting your account"
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "bold": true,
              "text": "Join as a guest"
            },
            {
              "text": " if you do not want to sign in. Some meetings do not let guests in."
            }
          ],
          [
            {
              "bold": true,
              "text": "Disconnect Google Calendar"
            },
            {
              "text": " on the Schedule page. This deletes the access keys we hold. To end access at Google too, remove Conclave in your Google security settings."
            }
          ],
          [
            {
              "bold": true,
              "text": "Delete your account."
            },
            {
              "text": " In the app, go to "
            },
            {
              "bold": true,
              "text": "Home"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Account"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Delete Account"
            },
            {
              "text": ". On the web, go to "
            },
            {
              "href": "https://conclave.acmvit.in/delete-account",
              "text": "conclave.acmvit.in/delete-account"
            },
            {
              "text": ". Deleting your account works at any time. It removes your scheduled meetings, webinars, booking pages, bookings, Google Calendar connection, the record of meeting codes you own, and your copied voice where we can find it."
            }
          ],
          [
            {
              "bold": true,
              "text": "Ask us."
            },
            {
              "text": " Email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " to ask to see, correct or delete information we hold about you. We answer within 30 days."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "What stays after you delete your account."
            },
            {
              "text": " Some copies cannot be removed right away or sit outside our control:"
            }
          ]
        ]
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "Encrypted backups stay until they run out (up to about 13 months)."
            }
          ],
          [
            {
              "text": "Server logs stay for 30 days."
            }
          ],
          [
            {
              "text": "Reports and support emails stay for 1 year."
            }
          ],
          [
            {
              "text": "Meetings other people host keep your name and email address if they invited you. Email us if you want those removed."
            }
          ],
          [
            {
              "text": "Past bookings stay in Google Calendar, yours and the other person's."
            }
          ],
          [
            {
              "text": "A meeting you are in goes on until people leave."
            }
          ],
          [
            {
              "text": "Copies other people saved from a meeting (such as screenshots, screen recordings, chat copies or saved live notes) stay on their devices."
            }
          ],
          [
            {
              "text": "Sign-in cookies on your other devices stay until you sign out on each device, and local settings and recent meetings stay on your device until you clear website data or remove the app."
            }
          ],
          [
            {
              "text": "To end sign-in access at Google too, remove Conclave in your Google account settings. We end it at Apple for you, and tell you if we could not."
            }
          ],
          [
            {
              "text": "If you made a copied voice in another browser and we could not find it, delete it in that browser's Voice messages settings or email us."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "children",
        "text": "Children"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave is for people aged 13 and over. If you think a child under 13 has used Conclave, email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " and we will delete the information we hold about them."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "changes",
        "text": "Changes"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "When we change this policy, we will update this page and the date at the top."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "contact",
        "text": "Contact"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "ACM-VIT"
            }
          ],
          [
            {
              "text": "VIT University, Vellore, Tamil Nadu 632014, India"
            }
          ],
          [
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " (read by the Conclave developers)"
            }
          ]
        ]
      }
    ]
  },
  "terms": {
    "title": "Terms of Use",
    "blocks": [
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Effective 30 December 2026"
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "These are the rules for using Conclave on the web, iPhone, iPad and Android. ACM-VIT runs the official Conclave service. By starting or joining a meeting, you agree to these terms. Our "
            },
            {
              "href": "https://conclave.acmvit.in/privacy",
              "text": "Privacy Policy"
            },
            {
              "text": " explains what we do with your information."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "the-short-version",
        "text": "The short version"
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "You must be at least 13 years old to use Conclave."
            }
          ],
          [
            {
              "text": "Do not abuse, harass or harm people, break the law, or share content you have no right to share."
            }
          ],
          [
            {
              "text": "Conclave is open source under the MIT License. These terms cover only the service ACM-VIT runs."
            }
          ],
          [
            {
              "text": "AI features can be wrong. When they run on keys Conclave provides, the AI company may choose to train its models on what it receives. You can add your own keys or host Conclave yourself."
            }
          ],
          [
            {
              "text": "Conclave comes as is, with no warranty. As far as the law allows, ACM-VIT is not liable for any claim, damage or loss from it."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "open-source-and-what-these-terms-cover",
        "text": "Open source and what these terms cover"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Conclave is open source under the MIT License, Copyright (c) 2026 ACM-VIT, at "
            },
            {
              "href": "https://github.com/ACM-VIT/conclave",
              "text": "github.com/ACM-VIT/conclave"
            },
            {
              "text": ". Anyone may use it, change it freely and deploy it on any infrastructure."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "The MIT License covers the Conclave software. These terms cover only the service ACM-VIT runs. When someone else runs Conclave, that person is responsible for it, and their own terms and privacy policy apply."
            }
          ]
        ]
      },
      {
        "kind": "table",
        "header": [
          "What you use",
          "Who runs it",
          "Which rules apply"
        ],
        "rows": [
          [
            [
              {
                "text": "Conclave hosted by ACM-VIT"
              }
            ],
            [
              {
                "text": "ACM-VIT"
              }
            ],
            [
              {
                "text": "These terms and our Privacy Policy"
              }
            ]
          ],
          [
            [
              {
                "text": "Conclave hosted by someone else"
              }
            ],
            [
              {
                "text": "That person or group"
              }
            ],
            [
              {
                "text": "Their own terms and privacy policy"
              }
            ]
          ],
          [
            [
              {
                "text": "Your own AI key"
              }
            ],
            [
              {
                "text": "You and that AI company"
              }
            ],
            [
              {
                "text": "Your agreement with that AI company"
              }
            ]
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "who-can-use-conclave",
        "text": "Who can use Conclave"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "You must be at least 13 years old. If the law where you live says you need a parent's permission, you must have it."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "You can join many meetings as a guest. If you sign in, keep your account safe."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "what-you-must-not-do",
        "text": "What you must not do"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We do not accept abuse or harmful content on Conclave. Do not:"
            }
          ]
        ]
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "harass, bully or threaten anyone"
            }
          ],
          [
            {
              "text": "attack people for who they are, such as their race, religion, caste, disability, gender or sexuality"
            }
          ],
          [
            {
              "text": "show or share sexual content"
            }
          ],
          [
            {
              "text": "share anything that sexualizes or harms a child"
            }
          ],
          [
            {
              "text": "show, threaten or encourage violence or self-harm"
            }
          ],
          [
            {
              "text": "send spam, run scams or pretend to be someone else"
            }
          ],
          [
            {
              "text": "share someone's private information, voice or image without their permission"
            }
          ],
          [
            {
              "text": "record people without telling them, or where the law does not allow it"
            }
          ],
          [
            {
              "text": "share content you have no right to share"
            }
          ],
          [
            {
              "text": "break the law, or help someone else break it"
            }
          ],
          [
            {
              "text": "try to break into Conclave, overload it, or enter a meeting you were removed from"
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "These rules cover everything in a meeting: video, sound, screen sharing, chat, photos, names, games, the shared browser and anything you ask an AI feature to make."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "reporting-and-removing-people",
        "text": "Reporting and removing people"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Anyone in a meeting can report a person or a message. Choose "
            },
            {
              "bold": true,
              "text": "Report"
            },
            {
              "text": " in the person's menu or the message's menu. You can also email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": ". See "
            },
            {
              "href": "https://conclave.acmvit.in/support",
              "text": "Support"
            },
            {
              "text": " for the steps. The Conclave developers look at reports within 24 hours."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Hosts can remove people from a meeting. In the phone apps, hosts can also block a person from coming back to that meeting."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We can remove people from meetings, block them and end meetings that break these rules. We may tell the police or another authority when someone is in danger or the law requires it."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "hosting-a-meeting-and-live-notes",
        "text": "Hosting a meeting and live notes"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Hosts run their own meetings. You decide who can join and what happens there. Please act when someone breaks these rules."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Anyone who turns on live notes (not only the host) must tell everyone in the meeting that their speech is being sent to an AI company. Conclave shows a notice when live notes are on, but you must still make sure everyone knows and get their permission where the law requires it."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "ai-features-and-ai-keys",
        "text": "AI features and AI keys"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "AI can make mistakes."
            },
            {
              "text": " Live notes, meeting minutes, Conclave AI and the other AI features can be wrong. They can miss words, name the wrong speaker or make things up. Check anything important. Do not rely on them for medical, legal, money or safety decisions."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Copied voices."
            },
            {
              "text": " Only copy your own voice. Do not use a copied voice to trick anyone."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Keys Conclave provides."
            },
            {
              "text": " When a feature runs on a key Conclave provides, the AI company may choose to use what it receives to train its models, and we do not control that."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Your own keys and self-hosting."
            },
            {
              "text": " People can add their own keys. With your own key, your agreement with that AI company decides how your data is used, and you pay its charges. Better still, you can host Conclave yourself on your own infrastructure. Keep in mind that self-hosted Conclave still sends data to an AI company if it is set up to use one."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "your-content",
        "text": "Your content"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "What you say, write and share stays yours. You let us send it to the people in your meeting and to the services that make the features you use work."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "other-services",
        "text": "Other services"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Some features use other companies' services, and their terms apply too. If you use YouTube in Conclave, you agree to the "
            },
            {
              "href": "https://www.youtube.com/t/terms",
              "text": "YouTube Terms of Service"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "no-warranty-and-no-liability",
        "text": "No warranty and no liability"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Provided as is."
            },
            {
              "text": " The Conclave software is provided under the MIT License, and the hosted service ACM-VIT runs is provided as is and as available, without any warranty of any kind. We do not promise that Conclave will always work, stay online, be free of bugs or never lose information. It can stop or change without notice. Do not use Conclave for emergency calls, and keep your own copy of anything important."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "No liability."
            },
            {
              "text": " The MIT License states that the authors and copyright holders are not liable for any claim, damage or other liability from the software. For the hosted service ACM-VIT runs, as far as the law allows, ACM-VIT and the people who build or run Conclave are not liable for any claim, damage or loss that comes from using Conclave or not being able to use it. This includes lost data, missed meetings, mistakes by AI features or actions of other people in a meeting."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "bold": true,
              "text": "Rights you keep."
            },
            {
              "text": " Nothing in these terms takes away rights that the law does not let you give up."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "ending-your-use",
        "text": "Ending your use"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "You can stop using Conclave at any time. You can delete your account in the app under "
            },
            {
              "bold": true,
              "text": "Home"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Account"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Delete Account"
            },
            {
              "text": ", or on the web at "
            },
            {
              "href": "https://conclave.acmvit.in/delete-account",
              "text": "conclave.acmvit.in/delete-account"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We can stop you from using Conclave if you break these terms or put other people at risk. If you think we made a mistake, email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "changes",
        "text": "Changes"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We may change these terms. We will update this page and the date at the top. If you use Conclave after that, the new terms apply."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "law",
        "text": "Law"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "The laws of India apply to these terms and to your use of the Conclave service ACM-VIT runs. Any legal dispute will be decided by the courts of Vellore, Tamil Nadu, India."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "contact",
        "text": "Contact"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "ACM-VIT"
            }
          ],
          [
            {
              "text": "VIT University, Vellore, Tamil Nadu 632014, India"
            }
          ],
          [
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " (read by the Conclave developers)"
            }
          ]
        ]
      }
    ]
  },
  "support": {
    "title": "Support",
    "blocks": [
      {
        "kind": "heading",
        "id": "get-help",
        "text": "Get help"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": ". The Conclave developers read it. Tell us:"
            }
          ]
        ]
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "what happened, and when"
            }
          ],
          [
            {
              "text": "whether you use the website or the app, and on which device"
            }
          ],
          [
            {
              "text": "the meeting code, if it is about a meeting"
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Do not send passwords or AI keys."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "report-someone-during-a-meeting",
        "text": "Report someone during a meeting"
      },
      {
        "kind": "list",
        "ordered": true,
        "items": [
          [
            {
              "text": "Open the menu for the person or the message."
            }
          ],
          [
            {
              "text": "Choose "
            },
            {
              "bold": true,
              "text": "Report"
            },
            {
              "text": "."
            }
          ],
          [
            {
              "text": "Pick a reason. You can add details."
            }
          ],
          [
            {
              "text": "Choose "
            },
            {
              "bold": true,
              "text": "Send Report"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We get the meeting code, the names and account details of both people, and the message if you reported one. We do not tell the person you reported or anyone else in the meeting. We look at reports within 24 hours."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "You can also:"
            }
          ]
        ]
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "bold": true,
              "text": "Hide their messages."
            },
            {
              "text": " Choose "
            },
            {
              "bold": true,
              "text": "Hide Messages"
            },
            {
              "text": " in the person's menu."
            }
          ],
          [
            {
              "bold": true,
              "text": "Ask the host to remove them."
            },
            {
              "text": " In the phone apps, the host can also block them from coming back to that meeting."
            }
          ],
          [
            {
              "bold": true,
              "text": "Leave the meeting."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "If someone is in danger, call your local emergency number first. We do not watch meetings and cannot send help."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "report-someone-after-a-meeting",
        "text": "Report someone after a meeting"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " with:"
            }
          ]
        ]
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "the meeting code"
            }
          ],
          [
            {
              "text": "the date and time"
            }
          ],
          [
            {
              "text": "the name the person used"
            }
          ],
          [
            {
              "text": "what happened"
            }
          ],
          [
            {
              "text": "a screenshot, if you have one"
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Write soon. Chat is deleted when the meeting closes, so we may not be able to look it up."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "If the report is about sexual content involving a child, do not send us the picture. Tell us what you saw and contact the police."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "delete-your-account",
        "text": "Delete your account"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "In the app, go to "
            },
            {
              "bold": true,
              "text": "Home"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Account"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Delete Account"
            },
            {
              "text": ". On the web, go to "
            },
            {
              "href": "https://conclave.acmvit.in/delete-account",
              "text": "conclave.acmvit.in/delete-account"
            },
            {
              "text": ". That page says what we delete, what stays, and what to do if you cannot sign in."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "ask-about-your-information",
        "text": "Ask about your information"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " to ask to see, correct or delete information we hold about you. We answer within 30 days. The "
            },
            {
              "href": "https://conclave.acmvit.in/privacy",
              "text": "Privacy Policy"
            },
            {
              "text": " and the "
            },
            {
              "href": "https://conclave.acmvit.in/terms",
              "text": "Terms of Use"
            },
            {
              "text": " say more."
            }
          ]
        ]
      }
    ]
  },
  "delete-account": {
    "title": "Delete your account",
    "blocks": [
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "You can delete your Conclave account on this page at any time, or in the app under "
            },
            {
              "bold": true,
              "text": "Home"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Account"
            },
            {
              "text": ", then "
            },
            {
              "bold": true,
              "text": "Delete Account"
            },
            {
              "text": ". Read what we delete and what stays, then go to "
            },
            {
              "href": "#delete-it-now",
              "text": "Delete it now"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "what-we-delete",
        "text": "What we delete"
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "Meetings and webinars you host, your booking pages, and bookings made with your email address. We cancel upcoming bookings and email the other person."
            }
          ],
          [
            {
              "text": "Your Google Calendar connection. We also end that access at Google."
            }
          ],
          [
            {
              "text": "The link between your email address and the meeting codes you own."
            }
          ],
          [
            {
              "text": "Your copied voice, where we can find it."
            }
          ],
          [
            {
              "text": "Your sign-in on this device."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "what-stays",
        "text": "What stays"
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "text": "Encrypted backups, for up to about 13 months."
            }
          ],
          [
            {
              "text": "Server logs, for 30 days."
            }
          ],
          [
            {
              "text": "Reports and support emails, for 1 year."
            }
          ],
          [
            {
              "text": "Meetings other people host, with your name and email address if they invited you. Email us if you want those removed."
            }
          ],
          [
            {
              "text": "Past bookings in Google Calendar, yours and the other person's."
            }
          ],
          [
            {
              "text": "A meeting you are in. It goes on until people leave."
            }
          ],
          [
            {
              "text": "Copies other people saved from a meeting, and emails already sent."
            }
          ],
          [
            {
              "text": "Your sign-in on other devices, until you sign out on each one."
            }
          ],
          [
            {
              "text": "Settings and recent meetings on your device, until you clear website data or remove the app."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "The "
            },
            {
              "href": "https://conclave.acmvit.in/privacy",
              "text": "Privacy Policy"
            },
            {
              "text": " says more about what we keep."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "before-you-delete",
        "text": "Before you delete"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "If you made a copy of your voice, delete your account in the browser where you made it. We can only find the copy from there. You can also delete just the copy: open device settings in that browser, go to Voice messages, and choose "
            },
            {
              "bold": true,
              "text": "Delete my voice"
            },
            {
              "text": "."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "delete-it-now",
        "text": "Delete it now"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "If something goes wrong, stay signed in and try again. Some things may already be deleted."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "after-you-delete",
        "text": "After you delete"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "You can sign in again with the same account, but your meetings, booking pages and bookings do not come back."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "To end sign-in access too:"
            }
          ]
        ]
      },
      {
        "kind": "list",
        "ordered": false,
        "items": [
          [
            {
              "bold": true,
              "text": "Google:"
            },
            {
              "text": " open your Google account, find the apps connected to it, and remove Conclave."
            }
          ],
          [
            {
              "bold": true,
              "text": "Apple:"
            },
            {
              "text": " we do this for you. If we tell you we could not, open Settings on your iPhone, tap your name, then Sign-In & Security, then Sign in with Apple, and remove Conclave."
            }
          ]
        ]
      },
      {
        "kind": "heading",
        "id": "if-you-cannot-sign-in",
        "text": "If you cannot sign in"
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "Email "
            },
            {
              "text": "conclave@acmvit.in",
              "href": "mailto:conclave@acmvit.in"
            },
            {
              "text": " from the email address of your account and write \"Delete my Conclave data\". If you cannot use that address, write from another one and tell us which address your account uses. We may ask for proof that it is yours. Do not send a password or a photo of an ID."
            }
          ]
        ]
      },
      {
        "kind": "paragraph",
        "lines": [
          [
            {
              "text": "We answer within 30 days. If you only joined as a guest, you have no account, but you can still ask us to remove something from a booking."
            }
          ]
        ]
      }
    ]
  }
} satisfies Record<string, LegalDocument>;
