"use client";

import { createElement, useEffect } from "react";

import type { SignInProvider } from "./flow";

export interface SignInProps {
  baseURL?: string;
  basePath?: `/${string}`;
  providers?: readonly SignInProvider[];
  successPath?: `/${string}`;
}

export function SignIn({ baseURL, basePath, providers, successPath }: SignInProps) {
  useEffect(() => {
    void import("./register");
  }, []);
  return createElement("lumen-auth-sign-in", {
    "base-url": baseURL,
    "base-path": basePath,
    providers: providers && JSON.stringify(providers),
    "success-path": successPath,
  });
}
