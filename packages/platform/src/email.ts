import nodemailer from 'nodemailer';

export interface Email {
  /** Stable per logical message: it becomes the Message-ID, so a retry is recognizably the same. */
  id: string;
  to: string;
  subject: string;
  text: string;
}

export interface EmailTransport {
  send(email: Email): Promise<void>;
  close(): void;
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();

export function createSmtpTransport(url: string, from: string): EmailTransport {
  const transport = nodemailer.createTransport(url);
  return {
    async send(email) {
      await transport.sendMail({
        from,
        // The object form stops one address field from naming several recipients.
        to: { name: '', address: oneLine(email.to) },
        subject: oneLine(email.subject),
        text: email.text,
        messageId: `<${email.id}@certiflow>`,
      });
    },
    close: () => transport.close(),
  };
}

export interface TestTransport extends EmailTransport {
  readonly sent: Email[];
  failNext(times: number): void;
}

export function createTestTransport(): TestTransport {
  const sent: Email[] = [];
  let failures = 0;
  return {
    sent,
    failNext(times) {
      failures = times;
    },
    async send(email) {
      if (failures > 0) {
        failures -= 1;
        throw new Error('Simulated SMTP failure');
      }
      sent.push(email);
    },
    close() {},
  };
}
