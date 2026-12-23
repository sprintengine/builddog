// Bark's mark and its name. The mark is BuildDog's dog, block for block, with the
// muzzle split in two so that the mouth can open. The drawings are the ones in
// Bark's own repository; when they change there, copy them here again.

export const BLOCKS = {
  earB: 'M341 302L413 62Q443 -4 491 56L659 284L659 420L341 420Z',
  earF: 'M725 284L791 50Q821 -16 869 44L1043 284L1043 420L725 420Z',
  head: 'M215 464Q215 320 341 302L1043 284Q1175 290 1175 428L1175 566L1151 566Q1097 572 1091 644L929 644Q785 644 785 788L785 1064L371 1064Q215 1064 215 908Z',
  nose: 'M1223 572L1397 572Q1469 572 1469 644L1469 686Q1469 758 1397 758L1223 758Q1151 758 1151 686L1151 644Q1151 572 1223 572Z',
  eyes: 'M689 410L713 410Q761 410 761 458L761 548Q761 596 713 596L689 596Q641 596 641 548L641 458Q641 410 689 410ZM989 410L1001 410Q1049 410 1049 458L1049 512Q1049 560 1001 560L989 560Q941 560 941 512L941 458Q941 410 989 410Z',
  snout: 'M839 800Q839 698 941 698L1103 698Q1121 812 1223 812L1451 812L1451 826Q1451 894 1383 894L839 894Z',
  chin: 'M839 950L1290 950Q1360 950 1360 1020L1360 1034Q1360 1104 1290 1104L950 1104Q839 1104 839 1000Z',
}

// How far the head tips back, in degrees, and the points that it and the chin turn on.
export const POSE = { tilt: -12, neck: [500, 1064], hinge: [860, 980] }

// `open` is how far the chin drops, in degrees. --bark-eye colours the eyes.
export function barkMark(open = 20) {
  const b = BLOCKS
  return `<svg class="bark-mark" viewBox="60 -190 1500 1420" aria-hidden="true"><g fill="currentColor" transform="rotate(${POSE.tilt} ${POSE.neck.join(' ')})">${[b.earB, b.earF, b.head, b.snout, b.nose].map((d) => `<path d="${d}"/>`).join('')}<path d="${b.eyes}" fill="var(--bark-eye, #fff6e9)"/><g class="bark-chin" style="transform-origin:${POSE.hinge.join('px ')}px;transform:rotate(${open}deg)"><path d="${b.chin}"/></g></g></svg>`
}

// "BARK" in the lettering of BuildDog's wordmark. The B is BuildDog's own.
const LETTERS = {
  B: 'M614.79 20.00 Q666.79 20.00 705.72 41.50 Q744.65 63.00 761.86 102.00 Q779.07 141.00 768.87 189.00 Q741.87 316.00 619.86 349.00 L619.01 353.00 Q743.63 383.00 713.45 525.00 Q701.97 579.00 666.65 620.50 Q631.33 662.00 580.44 685.00 Q529.55 708.00 474.55 708.00 L10.55 708.00 L125.76 166.00 L266.79 20.00 L614.79 20.00 Z M320.82 288.00 L472.82 288.00 Q494.82 288.00 512.62 272.50 Q530.41 257.00 535.30 234.00 L537.43 224.00 Q542.10 202.00 530.40 186.50 Q518.69 171.00 497.69 171.00 L345.69 171.00 Z M265.56 548.00 L433.56 548.00 Q455.56 548.00 473.35 532.50 Q491.15 517.00 496.04 494.00 L498.16 484.00 Q503.05 461.00 491.85 445.50 Q480.64 430.00 458.64 430.00 L290.64 430.00 Z',
  A: 'M-10 708L236 20H500L746 708H512L474 588H262L224 708ZM312 434H424L368 236Z',
  R: 'M0 708V20H390Q640 20 640 238Q640 398 492 446L660 708H408L272 470H221V708ZM221 178V318H364Q420 318 420 248Q420 178 364 178Z',
  K: 'M0 708V20H221V282L432 20H702L436 336L716 708H444L282 484L221 552V708Z',
}
const slanted = (x, d) => `<path fill-rule="evenodd" transform="matrix(1 0 -.2126 1 ${x + 150.5} 0)" d="${d}"/>`
export const barkWord = () =>
  `<svg class="bark-word" viewBox="0 0 2960 728" aria-hidden="true" fill="currentColor"><path fill-rule="evenodd" d="${LETTERS.B}"/>${slanted(700, LETTERS.A)}${slanted(1500, LETTERS.R)}${slanted(2190, LETTERS.K)}</svg>`
