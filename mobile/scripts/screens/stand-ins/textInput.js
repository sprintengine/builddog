import TextInput from "react-native-web/dist/exports/TextInput";

// The web half says which field has the keyboard under the older name alone.
TextInput.State.currentlyFocusedInput ??= () => TextInput.State.currentlyFocusedField();

export default TextInput;
