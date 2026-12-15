"use client";

import { createElement, useEffect } from "react";

export interface SignInProps {
  baseURL?: string;
  basePath?: `/${string}`;
  successPath?: `/${string}`;
}

export function SignIn({ baseURL, basePath, successPath }: SignInProps) {
  useEffect(() => {
    void import("./register");
  }, []);
  return createElement("lumen-auth-sign-in", {
    "base-url": baseURL,
    "base-path": basePath,
    "success-path": successPath,
  });
}
