/**
 * Cheap checks that catch form-filling robots whether or not reCAPTCHA is switched on.
 * The robots that sign up here type a random run of letters as a name
 * ("nvkoCcfSZBkyyOKhlCKMYE"): no spaces, a dozen letters or more, capitals scattered
 * through the middle. No person's name looks like that.
 */
export function looksRandom(s?: string | null): boolean {
  const t = (s ?? '').trim();
  if (t.length < 12 || !/^[A-Za-z]+$/.test(t)) return false;
  let flips = 0;
  for (let i = 1; i < t.length; i++) if (/[a-z]/.test(t[i - 1]!) && /[A-Z]/.test(t[i]!)) flips++;
  return flips >= 3;
}

/** True when any of the names given is robot gibberish. */
export const robotNames = (...names: (string | null | undefined)[]): boolean => names.some(looksRandom);
