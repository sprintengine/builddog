import { createElement } from "react";
import Image from "react-native-web/dist/exports/Image";

// The web half's `onLoad` leaves out the picture's own size, which a phone's
// gives and a picture in a chat is laid out by.
function SizedImage({ onLoad, ...props }) {
  const uri = props.source?.uri;
  const loaded =
    onLoad && uri
      ? () => Image.getSize(uri, (width, height) => onLoad({ nativeEvent: { source: { width, height, uri } } }))
      : onLoad;
  return createElement(Image, { ...props, ...(loaded ? { onLoad: loaded } : {}) });
}

export default Object.assign(SizedImage, Image);
