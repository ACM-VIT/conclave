import type { Metadata } from "next";
import { REPORT_CONTACT_EMAIL } from "@conclave/meeting-core/report";
import { font } from "@conclave/ui-tokens";

export const metadata: Metadata = {
  title: "Support",
};

const HEADING = "text-[17px] leading-snug text-[#fafafa]";

const ContactLink = () => (
  <a
    href={`mailto:${REPORT_CONTACT_EMAIL}`}
    className="text-[#fafafa] underline decoration-[#fafafa]/30 underline-offset-2 hover:decoration-[#fafafa]"
  >
    {REPORT_CONTACT_EMAIL}
  </a>
);

export default function SupportPage() {
  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-5 py-12 text-[15px] leading-relaxed text-[#fafafa]/75 sm:py-20">
      <h1 className="text-[26px] leading-tight text-[#fafafa]" style={{ fontFamily: font.display }}>
        Support
      </h1>
      <p className="mt-3">
        For help with Conclave, email <ContactLink />.
      </p>

      <h2 className={`mt-10 ${HEADING}`} style={{ fontFamily: font.display }}>
        Report someone
      </h2>
      <ul className="mt-3 list-disc space-y-2 pl-5">
        <li>To report a person, open the participants list, find their name and choose Report.</li>
        <li>To report a message, open the chat, find the message and choose Report.</li>
      </ul>
      <p className="mt-3">
        The report goes to the Conclave team with the meeting code and both people&apos;s names and
        account details. If you report a message, the message is included. The person is not told.
      </p>
      <p className="mt-3">
        If the meeting is over, email <ContactLink /> with the meeting code and the person&apos;s
        name.
      </p>
    </main>
  );
}
