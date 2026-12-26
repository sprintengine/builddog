import { createElement, forwardRef } from "react";
import StyleSheet from "react-native-web/dist/exports/StyleSheet";
import View from "react-native-web/dist/exports/View";

// A phone draws a view's gradient from this style; the web half knows the same
// thing by its web name, and without it no picture showed a fade.
const withGradient = (style) => {
  const flat = StyleSheet.flatten(style);
  if (!flat?.experimental_backgroundImage) return style;
  const { experimental_backgroundImage: backgroundImage, ...rest } = flat;
  return { ...rest, backgroundImage };
};

export default forwardRef(function GradientView({ style, ...props }, ref) {
  return createElement(View, { ...props, ref, style: withGradient(style) });
});
