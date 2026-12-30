import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import { copy } from "../../../../src/shared/copy";
import { NeedsSettings } from "../conversations/needsSettings";

/**
 * The side that the phone draws the picture at. It is smaller than a window's
 * (`STUDIO_PROJECT_PICTURE_SIDE`), because an iPhone writes a wide-colour photo
 * as a PNG with 16 bits a channel, and one of a window's size is often over
 * what a server takes. At this side a photo, which has no clear parts, is about
 * 393 KB before it is compressed, so it always fits.
 */
const PHONE_PICTURE_SIDE = 256;

/**
 * One of the phone's photos as a project keeps a picture: a small square PNG.
 * The person frames it in the phone's own square, and what is not square after
 * that is cut from its middle. Null when they cancel.
 */
export async function pickProjectPicture(): Promise<string | null> {
  const { granted } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!granted) throw new NeedsSettings(copy.phone.projects.photoAccess);
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1] });
  const uri = picked.canceled ? undefined : picked.assets?.[0]?.uri;
  if (!uri) return null;
  // Drawn once first, which turns it upright, so that its sides are the ones that are seen.
  const whole = await ImageManipulator.manipulate(uri).renderAsync();
  const side = Math.min(whole.width, whole.height);
  const square = await ImageManipulator.manipulate(whole)
    .crop({
      originX: Math.floor((whole.width - side) / 2),
      originY: Math.floor((whole.height - side) / 2),
      width: side,
      height: side,
    })
    .resize({ width: PHONE_PICTURE_SIDE, height: PHONE_PICTURE_SIDE })
    .renderAsync();
  const { base64 } = await square.saveAsync({ base64: true, format: SaveFormat.PNG });
  // not-copy: whoever asked says in its own words that the picture can't be used.
  if (!base64) throw new Error("No usable picture");
  return `data:image/png;base64,${base64}`;
}
