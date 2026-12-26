// The phone's photos and camera: two pictures in the library, and a camera that
// the person has said no to, so that both ways it can go are drawn.
const picture = (ground, mark) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="${ground}"/><rect x="18" y="26" width="84" height="12" rx="6" fill="${mark}"/><rect x="18" y="50" width="60" height="12" rx="6" fill="${mark}"/><rect x="18" y="74" width="72" height="12" rx="6" fill="${mark}"/></svg>`)}`;

export const UIImagePickerPreferredAssetRepresentationMode = { Compatible: "compatible" };
export const requestMediaLibraryPermissionsAsync = async () => ({ granted: true });
export const requestCameraPermissionsAsync = async () => ({ granted: false, canAskAgain: false });
export const launchImageLibraryAsync = async () => ({
  canceled: false,
  assets: [
    { uri: picture("#e8e2d4", "#8a7f68"), fileName: "whiteboard-notes.jpg", mimeType: "image/jpeg", fileSize: 240_000 },
    { uri: picture("#24344a", "#7fa6d6"), fileName: "pairing-screen.jpg", mimeType: "image/jpeg", fileSize: 310_000 },
  ],
});
export const launchCameraAsync = async () => ({ canceled: true, assets: null });
