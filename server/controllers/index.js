// controllers/index.js

// modules
const fs = require("fs");
const path = require("path");

// local modules
const data = require("../data.js");
const asciidoc = require("../controllers/asciidoc.js");

// The sendFile options
const options = {
  dotfiles: "allow",
};

// read the extra stylesheet and wrap it to a style element
function getExtraStyle() {
  const stylesheet = data.config.asciidoc.stylesheet;
  if (!stylesheet) return "";
  const file =
    stylesheet === "dark" ? path.join(__dirname, "../styles/dark.css") : stylesheet;
  try {
    return `<style>${fs.readFileSync(file, "utf8")}</style>`;
  } catch (error) {
    console.log(`ERROR: Cannot read stylesheet '${file}': ${error.message}`);
    return "";
  }
}

// send page templates or AsciiDoc preview to clients
exports.page = (_req, res) => {
  if (data.preview.isFinished) {
    // send server has stopped HTML template
    res.sendFile(path.join(__dirname, "../templates/stop.html"), options);
  } else if (data.preview.filepath) {
    // send AsciiDoc file converted to HTML
    const version = data.preview.version; // the conversion blocks, so read it first
    res.send(
      asciidoc.convertAsciidocToHtml(
        data.config.asciidoc.converter,
        data.preview.filepath,
        data.config.cachedir,
      )
        .replace("</head>", () => getExtraStyle() + "</head>")
        .replace(
        '<script src="script.js">',
        `<script>window.previewVersion = ${version};</script><script src="script.js">`,
      ),
    );
  } else {
    // send server has started HTML template
    res.sendFile(path.join(__dirname, "../templates/wait.html"), options);
  }
};
