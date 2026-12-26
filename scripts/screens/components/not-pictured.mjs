// The shared components that no specimen shows, each with the reason. One that
// draws something and can stand alone gets a specimen instead of a line here.
// `npm run lint` refuses a line whose component has a specimen or is gone.

export const NOT_PICTURED = {
  CommandPalette: 'It lists what the whole app holds, so the walk of the app pictures it (screens/palette.mjs).',
  HiddenFileInput: 'It is never drawn: another control opens the file dialog through it.',
  TooltipsSuppressed: 'A setting for the tooltips inside it, which draws nothing.',
}
