// ============================================================================
//  Two Perspectives — the ONE file you may want to edit.
//
//  1) Change the two access codes below to your own secret words.
//  2) Make sure the GitHub repository is PRIVATE before you put real codes here.
//  3) Save (commit) the file on GitHub — the site redeploys by itself.
//
//  Until both codes are changed, the site refuses to let anyone register.
// ============================================================================

// The FIRST person uses this code to create their profile.
export const INITIAL_ACCESS_CODE = "1234567890";

// The SECOND person uses this code to join. Share it only with them.
export const INVITATION_CODE = "11234567890";

// How many days a login stays active on a device.
export const SESSION_DAYS = 60;

// Adjectives people can tap. Edit freely (one word or short phrase each).
export const POSITIVE_ADJECTIVES = [
  "Caring", "Lovely", "Kind", "Honest", "Helpful", "Friendly", "Intelligent",
  "Funny", "Loyal", "Supportive", "Generous", "Creative", "Patient",
  "Thoughtful", "Reliable", "Cheerful",
];

export const NEGATIVE_ADJECTIVES = [
  "Toxic", "Negative", "Lazy", "Selfish", "Rude", "Arrogant", "Careless",
  "Impatient", "Jealous", "Irresponsible", "Moody", "Stubborn", "Forgetful",
  "Dishonest", "Distant", "Controlling",
];

// ---------------------------------------------------------------------------
// Optional activities — emergency master switches.
// Set one to false and that activity is OFF for everyone (it can't be turned on
// from Settings until you set it back to true). The original site is never affected.
// Day to day you can also flip each one in the site: Settings → Activities.
export const ACTIVITIES = {
  letters: true, // Letters I Never Sent
  likes: true, // Things I Like & Dislike About You
  quiz: true, // How Well Do You Know Me?
};
