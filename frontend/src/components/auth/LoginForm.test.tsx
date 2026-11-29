import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const post = vi.fn();
const signIn = vi.fn();
const push = vi.fn();
vi.mock("@/lib/api", () => ({ default: { post: (...a: unknown[]) => post(...a) }, clearTokenCache: vi.fn() }));
vi.mock("next-auth/react", () => ({ signIn: (...a: unknown[]) => signIn(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useSearchParams: () => new URLSearchParams() }));

import { LoginForm } from "./LoginForm";

const fail = (status?: number, detail?: string) => Object.assign(new Error("x"), status === undefined ? {} : { response: { status, data: { detail } } });

async function signInWith(email = "owner@wanderwheel.example", password = "not-the-password") {
  render(<LoginForm />);
  await userEvent.type(screen.getByLabelText("Email"), email);
  await userEvent.type(screen.getByLabelText("Password"), password);
  await userEvent.click(screen.getByRole("button", { name: /Sign in/ }));
}

beforeEach(() => { post.mockReset(); signIn.mockReset(); push.mockReset(); });
afterEach(cleanup);

describe("sign in says what went wrong", () => {
  it("a wrong password is said under the password, with a way to reset it", async () => {
    post.mockRejectedValue(fail(401));
    await signInWith();
    const note = await screen.findByText(/don't match/);
    expect(note.closest("[role=alert]")?.id).toBe("login-password-error");
    expect(screen.getByRole("link", { name: "reset it" }).getAttribute("href")).toBe("/forgot-password");
    expect(signIn).not.toHaveBeenCalled();
  });

  it("an email the server cannot read is said under the email, never as an error code", async () => {
    post.mockRejectedValue(fail(422));
    await signInWith();
    expect((await screen.findByText(/doesn't look complete/)).closest("[role=alert]")?.id).toBe("login-email-error");
  });

  it("no answer from HAIP never reads as a wrong password", async () => {
    post.mockRejectedValue(fail());
    signIn.mockResolvedValue({ error: "CredentialsSignin" });
    await signInWith();
    expect(await screen.findByText(/HAIP didn't answer/)).toBeTruthy();
    expect(screen.queryByText(/don't match/)).toBeNull();
  });

  it("a right password goes on to the workspace", async () => {
    post.mockResolvedValue({ data: { access_token: "a", refresh_token: "r" } });
    signIn.mockResolvedValue({});
    await signInWith();
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
  });

  it("an account with an authenticator app asks for the 6-digit code, and a wrong code is said plainly", async () => {
    post.mockResolvedValueOnce({ data: { mfa_required: true, mfa_token: "t" } });
    await signInWith();
    expect(await screen.findByText("Enter the 6-digit code")).toBeTruthy();
    post.mockRejectedValueOnce(fail(400, "Invalid TOTP code"));
    await userEvent.type(screen.getByLabelText("Code"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText(/That code didn't work/)).toBeTruthy();
  });
});
