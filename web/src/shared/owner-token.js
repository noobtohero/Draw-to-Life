// The owner token is the capability that proves a creator may edit or publish
// their own work. It is stored per card in the browser until account support
// replaces it.
const OWNER_TOKEN_PREFIX = 'draw-to-life:owner:';

export function readOwnerToken(cardId) {
  return window.localStorage.getItem(`${OWNER_TOKEN_PREFIX}${cardId}`);
}

export function storeOwnerToken(cardId, token) {
  window.localStorage.setItem(`${OWNER_TOKEN_PREFIX}${cardId}`, token);
}
