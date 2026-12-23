// Job envelope — R0 LLD §9.2 (verbatim shape). Signing and verification live in the kernel
// (`@ems/kernel` enqueue); this is only the wire contract.
import { z } from 'zod';

import { Uuid7 } from '../primitives.js';

export const JobEnvelope = z.object({
  v: z.literal(1),
  kid: z.string(),
  tenantId: Uuid7,
  actorId: z.string(),
  actorType: z.enum(['USER', 'SYSTEM', 'PLATFORM_OPERATOR', 'SCIM', 'WEBHOOK']),
  iat: z.number().int(),
  nonce: z.string().length(22),
  jobName: z.string(),
  payloadHash: z.string().length(64),
  hmac: z.string().length(64),
});
export type JobEnvelope = z.infer<typeof JobEnvelope>;
export type UnsignedJobEnvelope = Omit<JobEnvelope, 'hmac'>;
