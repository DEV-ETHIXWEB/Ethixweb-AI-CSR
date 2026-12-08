import { firstName } from "./lead-sms";

const HOUR_MS = 60 * 60_000;
const SEND_HOUR = 10;

/** Off until both are set: the number must first be registered with the carriers for All Phase's customers. */
export function reviewConfig(): { link: string; serviceSid: string } | null {
  const link = process.env["REVIEW_LINK"];
  const serviceSid = process.env["REVIEW_SMS_SERVICE_SID"];
  return link && serviceSid ? { link, serviceSid } : null;
}

/**
 * "FINISHED 0188": the digits the team typed, empty when they forgot them.
 * Null when it is anything else. A bare "done" still means "booked", and any
 * extra word ("finished 0188 not yet") is not a clear enough yes.
 */
export function readFinished(text: string): string | null {
  const reply = /^\s*(finished|done)\b[\s:#-]*([\d\s().+-]*?)[\s.!]*$/i.exec(text);
  if (!reply) {
    return null;
  }
  const digits = (reply[2] ?? "").replace(/\D/g, "");
  return digits || reply[1]?.toLowerCase() === "finished" ? digits : null;
}

/** The booked customers whose phone number ends in these digits, from the texts we sent. One entry per phone, newest first. */
export function bookedCustomers(
  sentTexts: string[],
  digits: string,
): Array<{ name: string; phone: string }> {
  const found = new Map<string, { name: string; phone: string }>();
  for (const text of sentTexts) {
    const booked = /^Booked: (.*), \((\d{3})\) (\d{3})-(\d{4})$/.exec(text.split("\n")[0] ?? "");
    const phone = booked ? `+1${booked[2]}${booked[3]}${booked[4]}` : "";
    if (booked && phone.endsWith(digits) && !found.has(phone)) {
      found.set(phone, { name: booked[1] ?? "", phone });
    }
  }
  return [...found.values()];
}

/** 10 AM local time on the next day. */
export function reviewSendAt(now: number, timezone: string): Date {
  const local = (at: number): { day: string; hour: number } => {
    const date = new Date(at);
    return {
      day: date.toLocaleDateString("en-US", { timeZone: timezone }),
      hour: Number(
        date.toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: timezone }),
      ),
    };
  };
  const today = local(now).day;
  let at = Math.ceil(now / HOUR_MS) * HOUR_MS;
  while (local(at).day === today || local(at).hour !== SEND_HOUR) {
    at += HOUR_MS;
  }
  return new Date(at);
}

/** Goes to every finished customer, happy or not, and offers nothing in return: Google forbids both. */
export function reviewSms(name: string, link: string): string {
  const first = firstName(name);
  return `Hi${first ? ` ${first}` : ""}, thank you for choosing All Phase Plumbing! How did we do? Please leave us an honest Google review: ${link}\nReply STOP to opt out.`;
}
