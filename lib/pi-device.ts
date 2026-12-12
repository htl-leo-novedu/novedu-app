import { APIError, createAuthEndpoint } from "better-auth/api";
import {
  type DeviceAuthorizationGrant,
  redeemDeviceCode,
} from "better-auth/plugins/device-authorization";
import { z } from "zod";
import { issueCodingSession } from "@/lib/coding-session";

export const PI_CLIENT = "novedu-pi";

function invalidGrant(): never {
  throw new APIError("BAD_REQUEST", {
    error: "invalid_grant",
    error_description: "Invalid device code",
  });
}

// Only the CLI passes validateClient. Pi requests enter through the grant
// hook, which binds their purpose to the row before the browser reviews it.
export const piGrant: DeviceAuthorizationGrant = {
  requestSchemaFields: {},
  deviceCodeSchemaFields: {},
  authorizeRequest({ request }) {
    if (request.client_id !== PI_CLIENT) return undefined;
    if (request.user_id) invalidGrant();
    return { clientId: PI_CLIENT, deviceCodeFields: {} };
  },
  assertSessionRedemption({ deviceCode }) {
    if (deviceCode.clientId !== "novedu-cli") invalidGrant();
  },
  getVerificationContext: () => undefined,
};

export const piDevicePlugin = {
  id: "novedu-pi",
  endpoints: {
    piDeviceToken: createAuthEndpoint(
      "/device/pi-token",
      {
        method: "POST",
        metadata: { noStore: true },
        body: z.object({
          grant_type: z.literal("urn:ietf:params:oauth:grant-type:device_code"),
          client_id: z.literal(PI_CLIENT),
          device_code: z.string(),
        }),
      },
      async (ctx) => {
        // Share expiry, denial, polling interval and atomic single-use claim
        // with the CLI flow. This issuer never calls createSession.
        const { claimedDeviceCode } = await redeemDeviceCode({
          ctx,
          deviceCode: ctx.body.device_code,
          authorizeRedemption(row) {
            if (row.clientId !== PI_CLIENT) invalidGrant();
            return { ownershipWhere: { field: "clientId", value: PI_CLIENT }, context: undefined };
          },
          prepareRedemption: () => undefined,
        });
        ctx.setHeader("Cache-Control", "no-store");
        return ctx.json(await issueCodingSession(claimedDeviceCode.userId));
      },
    ),
  },
};
