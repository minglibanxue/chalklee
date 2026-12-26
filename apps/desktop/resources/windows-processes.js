// Windows Script Host (JScript). Read only. Never close a process or print its command line.
// The installer accepts only these explicit results, including on hosts where WSH is disabled.
var idle = 10, bridges = 11, desktop = 12, unknown = 13;

function isBridge(command) {
    // The installed launcher may use an 8.3 path or a directory junction for both files.
    // Match the complete invocation, including the optional custom connection argument.
    var args = [], token = /\s*(?:"([^"]+)"|([^\s"]+))(?=\s|$)/g;
    var end = 0, match;
    while ((match = token.exec(command)) !== null) {
        if (match.index !== end || args.length === 4) return false;
        args.push(match[1] || match[2]);
        end = token.lastIndex;
    }
    if (/\S/.test(command.substring(end))) return false;
    if (args.length !== 2 && !(args.length === 4 && args[2] === "--connection" && !/^-/.test(args[3]))) return false;
    var exe = args[0].toLowerCase();
    return /^(?:[a-z]:|\\)\\.*\\chalklee\.exe$/.test(exe) &&
        args[1].toLowerCase() === exe.replace(/chalklee\.exe$/, "resources\\mcp-bridge.mjs");
}

function inspect() {
    var target = WScript.Arguments(0).toLowerCase(), backup = WScript.Arguments(1).toLowerCase();
    var installer = Number(WScript.Arguments(2));
    var service = GetObject("winmgmts:\\\\.\\root\\cimv2");
    var processes = new Enumerator(service.ExecQuery(
        "SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE Name='ChalkLee.exe'"));
    var result = unknown;
    for (; !processes.atEnd(); processes.moveNext()) {
        var item = processes.item();
        if (Number(item.ProcessId) === installer) {
            if (result === unknown) result = idle;
            continue;
        }
        if (!item.CommandLine || !item.ExecutablePath) return unknown;
        var image = item.ExecutablePath.toLowerCase();
        // An editor, including one hidden in the tray, also has renderer processes.
        // One unrecognised invocation vetoes the whole upgrade, regardless of enumeration order.
        if (!isBridge(item.CommandLine)) return desktop;
        if (image !== target && image !== backup) return unknown;
        result = bridges;
    }
    return result;
}

WScript.Quit(inspect());
