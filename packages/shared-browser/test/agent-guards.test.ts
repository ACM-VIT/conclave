import assert from "node:assert/strict";
import test from "node:test";
import {
    buildAgentSearchUrl,
    validateAgentNavigationLink,
    validateAgentNavigationUrl,
} from "../src/kitesurf/agent.js";

test("agent navigation rejects local networks and credential-bearing URLs", () => {
    assert.throws(
        () => validateAgentNavigationUrl("http://127.0.0.1:3000"),
        /private network/,
    );
    assert.throws(
        () => validateAgentNavigationUrl("http://169.254.169.254/latest/meta-data"),
        /private network/,
    );
    assert.throws(
        () => validateAgentNavigationUrl("http://[::ffff:127.0.0.1]:3000"),
        /private network/,
    );
    assert.throws(
        () => validateAgentNavigationUrl("http://[::ffff:169.254.169.254]/latest/meta-data"),
        /private network/,
    );
    assert.throws(
        () => validateAgentNavigationUrl("https://user:pass@example.com"),
        /credentials/,
    );
    assert.equal(
        validateAgentNavigationUrl("https://example.com/research?q=kitesurf").hostname,
        "example.com",
    );
});

test("agent search builds a validated GET navigation without page input events", () => {
    const target = buildAgentSearchUrl(
        {
            pageUrl: "https://search.example/start",
            action: "/find?source=meeting",
            method: "get",
            fieldName: "q",
            inputType: "search",
            role: "",
            description: "Search",
            isSearchForm: true,
        },
        "Cloudflare Kitesurf",
    );

    assert.equal(target.origin, "https://search.example");
    assert.equal(target.pathname, "/find");
    assert.equal(target.searchParams.get("source"), "meeting");
    assert.equal(target.searchParams.get("q"), "Cloudflare Kitesurf");
});

test("agent search rejects unsafe or malformed form targets", () => {
    const submission = {
        pageUrl: "https://search.example/start",
        action: "/find",
        method: "get",
        fieldName: "q",
        inputType: "search",
        role: "",
        description: "Search",
        isSearchForm: true,
    };

    assert.throws(
        () => buildAgentSearchUrl({ ...submission, action: "http://[::ffff:127.0.0.1]" }, "x"),
        /private network/,
    );
    assert.throws(
        () => buildAgentSearchUrl({ ...submission, method: "post" }, "x"),
        /semantic GET search form/,
    );
    assert.throws(
        () => buildAgentSearchUrl({ ...submission, fieldName: "" }, "x"),
        /semantic GET search form/,
    );
    assert.throws(
        () => buildAgentSearchUrl({ ...submission, isSearchForm: false }, "x"),
        /semantic GET search form/,
    );
    assert.throws(
        () =>
            buildAgentSearchUrl(
                { ...submission, action: "https://attacker.example/search" },
                "x",
            ),
        /another site/,
    );
});

test("agent clicks only follow HTTP navigation links", () => {
    assert.equal(
        validateAgentNavigationLink({
            href: "https://example.com/research",
            description: "Read the research",
        }).pathname,
        "/research",
    );
    assert.throws(
        () => validateAgentNavigationLink(null),
        /only follow navigation links/,
    );
    assert.throws(
        () =>
            validateAgentNavigationLink({
                href: "javascript:alert(1)",
                description: "Open",
            }),
        /HTTP or HTTPS/,
    );
});
