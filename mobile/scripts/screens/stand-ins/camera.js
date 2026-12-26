import { createElement } from "react";
import { View } from "react-native";

// A camera that is allowed and sees nothing: a black picture, the same in every run.
export const CameraView = ({ style, children }) => createElement(View, { style: [style, { backgroundColor: "black" }] }, children);

export const useCameraPermissions = () => [{ granted: true, canAskAgain: true, status: "granted" }, async () => ({ granted: true })];
