// What the pictures start instead of the app's own first file: a paired
// desktop that answers (desktop.js), then the app as it is.
import { answerAsDesktop } from "./desktop";

answerAsDesktop();

// Required, not imported, so that the desktop is there before the app's first line runs.
const App = require("app-of-the-pictures").default;

export default App;
