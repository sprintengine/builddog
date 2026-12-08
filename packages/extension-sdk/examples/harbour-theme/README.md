# Harbour: a theme extension

A sample of the smallest extension there is: one colour theme and nothing
else (`"tier": "content"`), so it installs without an approval prompt.

`extension.json` lists the theme under `contributes.themes` with its id, the
name that the theme picker shows, and the path of its file.
`themes/harbour.json` holds the theme's scheme and its colours, in
BuildDog's own colour names. It sets the seven colours that every theme must
set, and two code colours of its own; BuildDog works out the rest of the
ramp, the hairlines and the accent's softer fills from those seven.

Install it from this folder in Settings ▸ Extensions, or with
`builddog-extension pack` and then the packed folder. Harbour is then listed
in Settings ▸ Appearance beside BuildDog's own themes.
