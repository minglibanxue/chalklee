// Runs without elevation. The caller has staged and verified a whole app in
// a private directory next to the installed bundle on the same filesystem.
#include <fcntl.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <removefile.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

static const char *installed = "../ChalkLee.app";
static const char *staged = "ChalkLee.app";
static const char *executable = "../ChalkLee.app/Contents/MacOS/ChalkLee";

static int same(const char *name, const struct stat *original) {
    struct stat item;
    return lstat(name, &item) == 0 && item.st_ino == original->st_ino && item.st_dev == original->st_dev;
}

static void launch(void) {
    char target[PATH_MAX];
    if (!realpath(executable, target) || chdir("/") != 0) _exit(1);
    int nullfd = open("/dev/null", O_RDWR);
    if (nullfd >= 0) {
        dup2(nullfd, STDIN_FILENO);
        dup2(nullfd, STDOUT_FILENO);
        if (nullfd > STDERR_FILENO) close(nullfd);
    }
    execl(target, target, (char *)NULL);
    _exit(1);
}

int main(int argc, char **argv) {
    char self[PATH_MAX], path[PATH_MAX];
    uint32_t length = sizeof(self);
    struct stat own, old, next, directory;
    pid_t parent = getppid();
    if (argc != 2 || parent <= 1 || geteuid() == 0 || strlen(argv[1]) != strlen(".chalklee-update-XXXXXX")
        || strncmp(argv[1], ".chalklee-update-", strlen(".chalklee-update-")) != 0
        || strchr(argv[1], '/') || _NSGetExecutablePath(self, &length) || stat(self, &own)
        || !same("../ChalkLee.app/Contents/MacOS/chalklee-update", &own)
        || stat(".", &directory) || directory.st_uid != getuid() || (directory.st_mode & 077)
        || !getcwd(path, sizeof(path)) || !strrchr(path, '/') || strcmp(strrchr(path, '/') + 1, argv[1])) return 1;

    if (lstat(installed, &old) || !S_ISDIR(old.st_mode) || lstat(staged, &next) || !S_ISDIR(next.st_mode)
        || old.st_uid != getuid() || next.st_uid != getuid() || old.st_dev != next.st_dev) return 1;

    // Only an explicit handoff lets us swap. An unexpected parent crash during startup does not.
    char command;
    if (write(STDOUT_FILENO, "R", 1) != 1 || read(STDIN_FILENO, &command, 1) != 1 || command != 'Y') return 1;
    for (int i = 0; i < 300 && getppid() == parent; ++i) usleep(100000);
    if (getppid() == parent || !same(installed, &old) || !same(staged, &next)) return 1;
    if (renamex_np(installed, staged, RENAME_SWAP) != 0) launch();

    pid_t child = fork();
    if (child == 0) {
        setenv("CHALKLEE_UPDATE_RECEIPT", argv[1], 1);
        launch();
    }
    for (int i = 0; child > 0 && i < 1200; ++i) {
        if (access("ready", F_OK) == 0) {
            // Retire only the original bundle after the new editor starts accepting documents.
            if (same(installed, &next) && same(staged, &old)) {
                removefile(staged, NULL, REMOVEFILE_RECURSIVE);
                unlink("ready");
                if (getcwd(path, sizeof(path)) && same(path, &directory)) rmdir(path);
            }
            return 0;
        }
        int status;
        if (waitpid(child, &status, WNOHANG) == child) {
            if (access("ready", F_OK) == 0) continue;
            break;
        }
        usleep(100000);
        // A slow but running app must never be swapped out underneath the user.
        if (i == 1199) return 1;
    }
    if (same(installed, &next) && same(staged, &old) && renamex_np(installed, staged, RENAME_SWAP) == 0) launch();
    return 1;
}
