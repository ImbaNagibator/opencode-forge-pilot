import { Plugin } from "@opencode/plugin"

/**
 * The Pilot feature lives in the TUI part. This server part is an intentionally empty stub
 * so the package can be installed through `plugins` in opencode.json like its siblings.
 */
export default Plugin.define({
  id: "opencode-forge-pilot",
  setup() {},
})
