import { describe, it, expect } from "vitest";
import { ownerForUser, userIdFromKeyOwner } from "./api-keys";

describe("userIdFromKeyOwner", () => {
  const id = "11111111-1111-1111-1111-111111111111";
  it("reads the user id back from a self-serve key's owner", () => {
    expect(userIdFromKeyOwner(ownerForUser(id))).toBe(id);
  });
  it("gives null for the demo key, admin-made owners and lookalikes", () => {
    expect(userIdFromKeyOwner("public")).toBeNull();
    expect(userIdFromKeyOwner("Matt's laptop")).toBeNull();
    expect(userIdFromKeyOwner(id)).toBeNull();
    expect(userIdFromKeyOwner(`user:${id}x`)).toBeNull();
    expect(userIdFromKeyOwner(`xuser:${id}`)).toBeNull();
  });
});
