// The older half of the phone's files. A phone that has saved nothing yet: every
// read finds no file, and a write is taken and forgotten.
export const cacheDirectory = "file:///cache/";
export const documentDirectory = "file:///document/";
export const EncodingType = { UTF8: "utf8", Base64: "base64" };
export const getInfoAsync = async () => ({ exists: false });
export const readDirectoryAsync = async () => [];
export const makeDirectoryAsync = async () => undefined;
export const writeAsStringAsync = async () => undefined;
export const deleteAsync = async () => undefined;
export const copyAsync = async () => undefined;
export const getContentUriAsync = async (uri) => uri;
export const readAsStringAsync = async (uri) => {
  throw new Error(`no file at ${uri}`);
};
export const createDownloadResumable = () => ({ downloadAsync: async () => null, cancelAsync: async () => undefined });
