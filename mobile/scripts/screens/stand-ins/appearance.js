import Appearance from "react-native-web/dist/exports/Appearance";

// The web half has no `setColorScheme`, which the theme calls as it mounts. The
// walk sets the browser's own colour scheme, so there is nothing to tell it.
export default { ...Appearance, setColorScheme: () => undefined };
