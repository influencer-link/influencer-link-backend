import { z } from "zod";

const disputeAttachmentSchema = z.object({
  url: z.string().url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === "https:" || protocol === "http:";
  }),
  fileName: z.string().trim().max(255).optional(),
  mimeType: z.string().trim().max(150).optional(),
  bytes: z.number().int().min(0).optional(),
});

export const participantDisputeMessageSchema = z.object({
  content: z.string().trim().max(5000).default(""),
  shareWithBoth: z.boolean().default(false),
  attachments: z.array(disputeAttachmentSchema).max(5).default([]),
}).refine(
  (value) => value.content.length > 0 || value.attachments.length > 0,
  { message: "Add a message or attach evidence." },
);

export type DisputeAttachmentInput = z.infer<typeof disputeAttachmentSchema>;
