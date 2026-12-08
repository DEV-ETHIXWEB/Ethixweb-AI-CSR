import { Inject, Injectable } from "@nestjs/common";
import type { StructuredLogger } from "@ethixweb/shared-kernel";
import { APP_LOGGER } from "../../shared/observability/app-logger.module";
import { leadSmsRecipients } from "./form-config";
import { renderLeadSms, type Lead } from "./lead-sms";
import { reviewSendAt, reviewSms } from "./review-request";

const REQUEST_TIMEOUT_MS = 8_000;
const DAY_MS = 24 * 60 * 60_000;
/** A spammed form must not flood the team's phones. */
const MAX_LEADS_PER_DAY = 50;

@Injectable()
export class LeadSmsService {
  private sentAt: number[] = [];
  /** Two people reporting the same job at once must not text the customer twice. */
  private readonly reviewAsked = new Set<string>();

  constructor(@Inject(APP_LOGGER) private readonly logger: StructuredLogger) {}

  /** Texts every recipient. True when at least one text was accepted, or there is nobody to text. */
  async notifyTeam(lead: Lead, callerPhone = lead.phone): Promise<boolean> {
    const recipients = leadSmsRecipients(callerPhone);
    this.sentAt = this.sentAt.filter((at) => Date.now() - at < DAY_MS);
    if (recipients.length === 0 || this.sentAt.length >= MAX_LEADS_PER_DAY) {
      this.logger.warn("form lead text not sent", {
        reason: recipients.length === 0 ? "no recipients configured" : "daily limit",
      });
      return true;
    }
    this.sentAt.push(Date.now());
    const body = renderLeadSms(lead);
    const results = await Promise.all(recipients.map((to) => this.send(to, body)));
    const sent = results.filter(Boolean).length;
    this.logger.info("form lead texted", { sent, recipients: recipients.length });
    return sent > 0;
  }

  /**
   * Asks a customer for a Google review at 10 AM the next day. Twilio holds the
   * text until then, so a restart cannot lose it. Once per customer, ever.
   */
  async scheduleReview(
    customer: { name: string; phone: string },
    { link, serviceSid }: { link: string; serviceSid: string },
  ): Promise<"scheduled" | "already_asked"> {
    if (this.reviewAsked.has(customer.phone)) {
      return "already_asked";
    }
    this.reviewAsked.add(customer.phone);
    try {
      const earlier = await this.textsSentTo(customer.phone, 1000);
      if (earlier.some((text) => text.includes(link))) {
        return "already_asked";
      }
      const timezone = process.env["TENANT_ROUTING_DEFAULT_TIMEZONE"] || "America/Los_Angeles";
      const response = await this.twilio("", {
        method: "POST",
        body: new URLSearchParams({
          To: customer.phone,
          From: process.env["FORM_SMS_FROM"] ?? "",
          MessagingServiceSid: serviceSid,
          ScheduleType: "fixed",
          SendAt: reviewSendAt(Date.now(), timezone).toISOString(),
          Body: reviewSms(customer.name, link),
        }),
      });
      if (!response.ok) {
        throw new Error(`Twilio answered ${response.status}`);
      }
      this.logger.info("review text scheduled", { numberEnding: customer.phone.slice(-4) });
      return "scheduled";
    } catch (error) {
      this.reviewAsked.delete(customer.phone);
      throw error;
    }
  }

  /** Our latest texts to this person, newest first. */
  async textsSentTo(phone: string, limit = 50): Promise<string[]> {
    const query = new URLSearchParams({
      To: phone,
      From: process.env["FORM_SMS_FROM"] ?? "",
      PageSize: String(limit),
    });
    const response = await this.twilio(`?${query.toString()}`);
    if (!response.ok) {
      throw new Error(`Twilio answered ${response.status}`);
    }
    const { messages } = (await response.json()) as { messages: Array<{ body: string }> };
    return messages.map((message) => message.body);
  }

  async send(to: string, body: string): Promise<boolean> {
    try {
      const response = await this.twilio("", {
        method: "POST",
        body: new URLSearchParams({ To: to, From: process.env["FORM_SMS_FROM"] ?? "", Body: body }),
      });
      if (response.ok) {
        return true;
      }
      this.logger.error("form lead text refused by Twilio", {
        httpStatus: response.status,
        numberEnding: to.slice(-4),
      });
    } catch (error) {
      this.logger.error("form lead text failed", {
        numberEnding: to.slice(-4),
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    return false;
  }

  private twilio(suffix: string, init: RequestInit = {}): Promise<Response> {
    const sid = process.env["TWILIO_ACCOUNT_SID"] ?? "";
    const auth = Buffer.from(`${sid}:${process.env["TWILIO_AUTH_TOKEN"] ?? ""}`).toString("base64");
    return fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json${suffix}`, {
      ...init,
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }
}
