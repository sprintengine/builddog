// The phone's own files, held in memory and empty at the start of every screen.
const held = new Map();
const join = (parts) => parts.map((part) => part?.uri ?? String(part)).join("/").replace(/([^:/])\/+/g, "$1/");

export class File {
  constructor(...parts) {
    this.uri = join(parts);
    this.name = this.uri.split("/").pop();
  }
  get exists() {
    return held.has(this.uri);
  }
  get size() {
    return held.get(this.uri)?.length ?? 0;
  }
  create() {
    held.set(this.uri, "");
  }
  write(content) {
    held.set(this.uri, content);
  }
  delete() {
    held.delete(this.uri);
  }
  async text() {
    return String(held.get(this.uri) ?? "");
  }
  async bytes() {
    return new TextEncoder().encode(await this.text());
  }
}

export class Directory {
  constructor(...parts) {
    this.uri = join(parts);
    this.exists = true;
  }
  create() {}
  delete() {}
  list() {
    return [...held.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri));
  }
}

export const Paths = { document: new Directory("file:///document"), cache: new Directory("file:///cache") };
