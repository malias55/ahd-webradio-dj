export const MUSIC_REVIEW_PENDING = "music-review-pending";
export const MUSIC_REVIEW_REJECTED = "music-review-rejected";
export const PRIVATE_MUSIC_KINDS = [MUSIC_REVIEW_PENDING, MUSIC_REVIEW_REJECTED];

const reviewers = new Set(["mali@autohaus-doerrschuck.de", "oemer@autohaus-doerrschuck.de"]);

export function canReviewMusic(user: { email: string } | null) {
  return !!user && reviewers.has(user.email.trim().toLowerCase());
}
