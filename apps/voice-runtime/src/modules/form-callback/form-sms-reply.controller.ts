import { Body, Controller, Header, HttpCode, Inject, Post, UseGuards } from "@nestjs/common";
import type { StructuredLogger } from "@ethixweb/shared-kernel";
import { APP_LOGGER } from "../../shared/observability/app-logger.module";
import { TwilioSignatureGuard } from "../telephony/interfaces/guards/twilio-signature.guard";
import { leadSmsRecipients, teamOf } from "./form-config";
import {
  ALREADY_BOOKED_REPLY,
  bookedSms,
  HELP_REPLY,
  latestLead,
  NO_LEAD_REPLY,
  pleaseCallSms,
  readReply,
} from "./lead-sms";
import { LeadSmsService } from "./lead-sms.service";
import { bookedCustomers, readFinished, reviewConfig } from "./review-request";

/**
 * The team answering YES or NO to a lead text. One YES from anyone closes the
 * lead for everyone. Anyone else texting the number gets no reply, as before.
 */
@UseGuards(TwilioSignatureGuard)
@Controller("webhooks/twilio")
export class FormSmsReplyController {
  constructor(
    private readonly leadSms: LeadSmsService,
    @Inject(APP_LOGGER) private readonly logger: StructuredLogger,
  ) {}

  @Post("form-sms")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  async reply(@Body() body: Record<string, string>): Promise<string> {
    const from = body["From"] ?? "";
    const team = teamOf(from);
    if (team.length === 0) {
      return twiml("");
    }
    const review = reviewConfig();
    const finished = review && readFinished(body["Body"] ?? "");
    const answer = finished === null ? readReply(body["Body"] ?? "") : "finished";
    this.logger.info("form lead reply", { answer, numberEnding: from.slice(-4) });
    try {
      return twiml(
        review && finished !== null
          ? await this.jobFinished(finished, from, review)
          : await this.answer(readReply(body["Body"] ?? ""), from, team, !!review),
      );
    } catch (error) {
      this.logger.error("form lead lookup failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
      return twiml("Sorry, that did not work. Please send your reply again.");
    }
  }

  private async answer(
    answer: ReturnType<typeof readReply>,
    from: string,
    team: string[],
    askWhenFinished: boolean,
  ): Promise<string> {
    if (answer === "other") {
      return HELP_REPLY;
    }
    const lead = latestLead(await this.leadSms.textsSentTo(from));
    if (!lead) {
      return NO_LEAD_REPLY;
    }
    if (lead.booked) {
      return ALREADY_BOOKED_REPLY;
    }
    if (answer === "no") {
      return pleaseCallSms(lead.details);
    }
    const others = team.filter((number) => number !== from);
    const toOthers = bookedSms(lead.details, false, askWhenFinished);
    await Promise.all(others.map((to) => this.leadSms.send(to, toOthers)));
    return bookedSms(lead.details, true, askWhenFinished);
  }

  /** The only thing that ever texts a customer: a team member names one booked job as finished. */
  private async jobFinished(
    digits: string,
    from: string,
    review: NonNullable<ReturnType<typeof reviewConfig>>,
  ): Promise<string> {
    if (digits.length < 4) {
      return "Which job? Reply FINISHED and the last 4 digits of the customer's phone number.";
    }
    // A tester can only ever finish a test customer's job.
    const customers = bookedCustomers(await this.leadSms.textsSentTo(from, 1000), digits).filter(
      ({ phone }) => leadSmsRecipients(phone).includes(from),
    );
    const [customer] = customers;
    if (!customer) {
      return `No booked job found for ${digits}. Please check the number.`;
    }
    if (customers.length > 1) {
      return "Two customers have that ending. Reply FINISHED and the full phone number.";
    }
    const result = await this.leadSms.scheduleReview(customer, review);
    return result === "scheduled"
      ? `Thank you! ${customer.name} will get the Google review text tomorrow at 10 AM.`
      : `${customer.name} was already asked for a review. Nothing more to do.`;
  }
}

function twiml(message: string): string {
  const escaped = message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${escaped ? `<Message>${escaped}</Message>` : ""}</Response>`;
}
