// The one address users write to for help, in every app (commons#149). It is on
// `sceneready.app`, the domain the apps send email from; `sceneready.tech`
// addresses are the marketing site's.

/** Where a user writes for help with any Scene Ready app. */
export const SUPPORT_EMAIL = 'support@sceneready.app';

/** A `mailto:` link to support, with the subject filled in when given. Pass the subject unencoded. */
export function supportMailto(subject?: string): string {
  const link = `mailto:${SUPPORT_EMAIL}`;
  return subject ? `${link}?subject=${encodeURIComponent(subject)}` : link;
}
