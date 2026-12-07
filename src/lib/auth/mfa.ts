/** D51: two-step sign-in state, from the verified token and the database. */
export type MfaStatus = {
  /** Staff and platform roles must use it. */
  required: boolean;
  /** Has a verified authenticator. */
  enrolled: boolean;
  /** This session passed the second step (`aal2`). */
  strong: boolean;
  recoveryCodesLeft: number;
};

/** Where a signed-in user must go before anything else, if anywhere. */
export function mfaGate(mfa: MfaStatus): "enrol" | "verify" | null {
  if (mfa.strong) return null;
  if (mfa.enrolled) return "verify";
  return mfa.required ? "enrol" : null;
}
