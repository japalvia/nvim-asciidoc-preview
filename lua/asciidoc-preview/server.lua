local config = require('asciidoc-preview.config')
local notify = require('asciidoc-preview.notify')
local commands = require('asciidoc-preview.config').commands

---@class asciidoc-preview.server
local M = {}

-- Commands run one after another. Concurrent curl processes can reach the
-- server out of order, so a stale cursor line would overwrite a newer one.
local queue = {}
local running = false

local function run_next()
  local cmd = table.remove(queue, 1)
  if not cmd then
    running = false
    return
  end
  running = true
  vim.system({ 'sh', '-c', cmd }, {}, vim.schedule_wrap(run_next))
end

local function enqueue(cmd)
  table.insert(queue, cmd)
  if not running then run_next() end
end

---Executes a command depending on whether the server is running or not.
--
-- NOTE: execute command with:
-- - io.popen(...)
--   - can read command output
--     - local handle = io.popen(command)
--     - local read = handle:read("*a")
-- - os.execute(...)
-- - execute('! ...')
-- - vim.api.nvim_command(...)
-- - vim.fn.jobstart(...) -> prefer vim.system() in Lua
-- - vim.system(...)
--
---@param cmd string The command to execute.
---@param server_must_run? boolean Whether the server must be running.
local function exec_command(cmd, server_must_run)
  server_must_run = server_must_run or true
  if M.is_running() == server_must_run then
    enqueue(cmd)
    -- os.execute(cmd)
    -- vim.system({ ... }, { detach = true }) -- needs separated arguments ('curl -s ...' -> { 'curl', '-s', ... })
  end
end

---Checks if the server is running.
---The correct server is validated with a simple Hi message.
---@return boolean?
function M.is_running()
  local handle = io.popen(commands.get_hi)
  if handle then
    local read = handle:read('*a')
    if read and read ~= '' and vim.json.decode(read)['hi'] == config.server.hi then
      return true
    else
      return false
    end
  end
  return nil
end

---Starts the server if it is not running.
function M.start()
  -- exec_command(command.start, false)
  if M.is_running() then
    notify.info('The preview server is already running.')
  else
    -- print('AsciiDocPreview: Starting ...')
    os.execute(commands.start) -- start server
    vim.wait(5000, M.is_running) -- Give server some time to start

    -- NOTE: With `io.popen()` nvim hangs sometimes
    --
    -- local handle = io.popen(command.start)
    -- if handle then
    --   -- read first output line => server is started
    --   local read = handle:read '*l'
    --   -- print(read)
    -- end
  end
end

---Stops the server.
function M.stop() exec_command(commands.post_stop) end

---Sends the options to the server.
function M.send_options()
  local stylesheet = config.options.preview.stylesheet
  if stylesheet ~= '' and stylesheet ~= 'dark' then stylesheet = vim.fn.expand(stylesheet) end
  local body = vim.json.encode({
    options = { converter = config.options.server.converter, stylesheet = stylesheet },
  })
  local json = "'" .. body:gsub("'", "'\\''") .. "'"
  local cmd = commands.put_options .. ' -H "Content-Type: application/json"' .. ' -d ' .. json
  exec_command(cmd)
end

---Sends the filepath and position to the server.
---@param filepath string The filename with the full path.
---@param position? integer The scroll position for the preview.
---@param line? integer The source line to scroll the preview to.
function M.send_file(filepath, position, line)
  position = position or -1
  line = line or 0
  local json = '\'{ "preview": { "filepath": "'
    .. filepath
    .. '", "position": '
    .. position
    .. ', "line": '
    .. line
    .. " } }'"
  local cmd = commands.put_file .. ' -H "Content-Type: application/json"' .. ' -d ' .. json
  exec_command(cmd)
end

---Sends the visual selection (a source line range) to the server, which
---highlights the matching blocks in the preview. Runs asynchronously, because
---it is called while moving the cursor. A `first_line` of `0` clears it.
---@param first_line integer The first selected source line (`0`: no selection).
---@param last_line? integer The last selected source line.
---@param bg? string The background color (CSS) of the highlight.
---@param fg? string The foreground color (CSS) of the highlight.
function M.send_selection(first_line, last_line, bg, fg)
  local body = vim.json.encode({
    selection = { first = first_line, last = last_line or first_line, bg = bg, fg = fg },
  })
  enqueue(
    "curl -s -X PUT '" .. config.server.url .. "/api/selection' -H 'Content-Type: application/json' -d '"
      .. body:gsub("'", "'\\''") .. "'"
  )
end

---Sends a notification to the server to initiate
---a reload of the preview website.
function M.send_page_notify() exec_command(commands.post_notify_page) end

---Sends a notification to the server to initiate
---a reload of the content of the preview website.
function M.send_content_notify() exec_command(commands.post_notify_body) end

return M
