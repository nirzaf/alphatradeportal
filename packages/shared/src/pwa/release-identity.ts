export const PWA_PROTOCOL_VERSION = 1;

export type PortalName = "buyer" | "admin" | "super_admin";

export type ReleaseIdentity = {
  portal: PortalName;
  buildId: string;
  releaseSha: string;
  deploymentGeneration: string;
  protocolVersion: number;
  removing?: boolean;
};

export function isReleaseIdentity(value: unknown): value is ReleaseIdentity {
  if (typeof value !== "object" || value === null) return false;
  const identity = value as Partial<ReleaseIdentity>;
  return (
    ["buyer", "admin", "super_admin"].includes(identity.portal ?? "") &&
    typeof identity.buildId === "string" &&
    identity.buildId.length <= 256 &&
    typeof identity.releaseSha === "string" &&
    identity.releaseSha.length <= 128 &&
    typeof identity.deploymentGeneration === "string" &&
    identity.deploymentGeneration.length <= 96 &&
    (identity.removing === undefined || typeof identity.removing === "boolean") &&
    identity.protocolVersion === PWA_PROTOCOL_VERSION
  );
}

export function createBuildId(
  portal: PortalName,
  releaseSha: string,
  deploymentGeneration: string,
) {
  return [portal, releaseSha, deploymentGeneration].join(":");
}

export function sameRelease(left: ReleaseIdentity, right: ReleaseIdentity) {
  return (
    left.portal === right.portal &&
    left.buildId === right.buildId &&
    left.releaseSha === right.releaseSha &&
    left.deploymentGeneration === right.deploymentGeneration &&
    left.protocolVersion === right.protocolVersion
  );
}
