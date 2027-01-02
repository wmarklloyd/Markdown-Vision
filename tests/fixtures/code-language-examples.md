# Markdown Vision: code language examples

This document exercises every language and format in the code-block language menu. Programming examples declare Earth, then call a function that visits the eight recognized planets, optionally includes Pluto, and prints `Hello, world!` at Earth. Set the Pluto switch to true to include Pluto as an optional ninth entry. Pluto is classified as a dwarf planet; the switch illustrates a conditional choice rather than asserting otherwise.

The samples are independent illustrations. Some need their usual compiler, runtime, database, or host environment; shell-session examples include prompts and output. Data formats illustrate the same subject without pretending that configuration files are executable programs.

## Python

```python
earth = 'Earth'
pluto_is_a_planet = False

def visit_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

visit_planets(earth, pluto_is_a_planet)
```

## JavaScript

```javascript
const earth = 'Earth';
const plutoIsAPlanet = false;
function visitPlanets(earth, includePluto) {
  const planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  if (includePluto) planets.push('Pluto');
  for (const planet of planets) {
    if (planet === earth) console.log('Hello, world!');
  }
}
visitPlanets(earth, plutoIsAPlanet);
```

## TypeScript

```typescript
const earth: string = 'Earth';
const plutoIsAPlanet: boolean = false;
function visitPlanets(earth: string, includePluto: boolean): void {
  const planets: string[] = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  if (includePluto) planets.push('Pluto');
  for (const planet of planets) {
    if (planet === earth) console.log('Hello, world!');
  }
}
visitPlanets(earth, plutoIsAPlanet);
```

## Java

```java
import java.util.ArrayList;
import java.util.List;

class SolarSystem {
  static void visitPlanets(String earth, boolean includePluto) {
    List<String> planets = new ArrayList<>(List.of(
        "Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"));
    if (includePluto) planets.add("Pluto");
    for (String planet : planets)
      if (planet.equals(earth)) System.out.println("Hello, world!");
  }
  public static void main(String[] args) {
    String earth = "Earth";
    boolean plutoIsAPlanet = false;
    visitPlanets(earth, plutoIsAPlanet);
  }
}
```

## C

```c
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

void visit_planets(const char *earth, bool include_pluto) {
    const char *planets[9] = {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"};
    int count = 8;
    if (include_pluto) planets[count++] = "Pluto";
    for (int i = 0; i < count; ++i)
        if (strcmp(planets[i], earth) == 0) puts("Hello, world!");
}
int main(void) {
    const char *earth = "Earth";
    bool pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
    return 0;
}
```

## C++

```cpp
#include <iostream>
#include <string>
#include <vector>

void visit_planets(const std::string& earth, bool include_pluto) {
    std::vector<std::string> planets = {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"};
    if (include_pluto) planets.push_back("Pluto");
    for (const auto& planet : planets)
        if (planet == earth) std::cout << "Hello, world!\n";
}
int main() {
    const std::string earth = "Earth";
    bool pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
}
```

## C#

```csharp
using System;
using System.Collections.Generic;

var earth = "Earth";
var plutoIsAPlanet = false;
void VisitPlanets(string earth, bool includePluto) {
    var planets = new List<string> { "Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune" };
    if (includePluto) planets.Add("Pluto");
    foreach (var planet in planets)
        if (planet == earth) Console.WriteLine("Hello, world!");
}
VisitPlanets(earth, plutoIsAPlanet);
```

## Go

```go
package main

import "fmt"

func visitPlanets(earth string, includePluto bool) {
    planets := []string{"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"}
    if includePluto { planets = append(planets, "Pluto") }
    for _, planet := range planets {
        if planet == earth { fmt.Println("Hello, world!") }
    }
}
func main() {
    earth := "Earth"
    plutoIsAPlanet := false
    visitPlanets(earth, plutoIsAPlanet)
}
```

## Rust

```rust
fn visit_planets(earth: &str, include_pluto: bool) {
    let mut planets = vec!["Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
    if include_pluto { planets.push("Pluto"); }
    for planet in planets {
        if planet == earth { println!("Hello, world!"); }
    }
}
fn main() {
    let earth = "Earth";
    let pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
}
```

## Ruby

```ruby
earth = 'Earth'
pluto_is_a_planet = false
def visit_planets(earth, include_pluto)
  planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
  planets << 'Pluto' if include_pluto
  planets.each { |planet| puts 'Hello, world!' if planet == earth }
end
visit_planets(earth, pluto_is_a_planet)
```

## PHP

```php
<?php
$earth = 'Earth';
$plutoIsAPlanet = false;
function visitPlanets(string $earth, bool $includePluto): void {
    $planets = ['Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    if ($includePluto) $planets[] = 'Pluto';
    foreach ($planets as $planet) {
        if ($planet === $earth) echo "Hello, world!\n";
    }
}
visitPlanets($earth, $plutoIsAPlanet);
```

## Swift

```swift
let earth = "Earth"
let plutoIsAPlanet = false
func visitPlanets(earth: String, includePluto: Bool) {
    var planets = ["Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
    if includePluto { planets.append("Pluto") }
    for planet in planets {
        if planet == earth { print("Hello, world!") }
    }
}
visitPlanets(earth: earth, includePluto: plutoIsAPlanet)
```

## Kotlin

```kotlin
fun visitPlanets(earth: String, includePluto: Boolean) {
    val planets = mutableListOf("Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune")
    if (includePluto) planets.add("Pluto")
    for (planet in planets) {
        if (planet == earth) println("Hello, world!")
    }
}
fun main() {
    val earth = "Earth"
    val plutoIsAPlanet = false
    visitPlanets(earth, plutoIsAPlanet)
}
```

## Bash

```bash
#!/usr/bin/env bash
earth=Earth
pluto_is_a_planet=false
visit_planets() {
  local earth="$1" include_pluto="$2" planet
  local -a planets=(Mercury Venus "$earth" Mars Jupiter Saturn Uranus Neptune)
  if "$include_pluto"; then planets+=(Pluto); fi
  for planet in "${planets[@]}"; do
    if [[ "$planet" == "$earth" ]]; then echo 'Hello, world!'; fi
  done
}
visit_planets "$earth" "$pluto_is_a_planet"
```

## PowerShell

```powershell
$earth = 'Earth'
$plutoIsAPlanet = $false
function Visit-Planets([string]$earth, [bool]$includePluto) {
    $planets = @('Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune')
    if ($includePluto) { $planets += 'Pluto' }
    foreach ($planet in $planets) {
        if ($planet -eq $earth) { Write-Output 'Hello, world!' }
    }
}
Visit-Planets $earth $plutoIsAPlanet
```

## Lua

```lua
local earth = 'Earth'
local pluto_is_a_planet = false
local function visit_planets(earth, include_pluto)
  local planets = { 'Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune' }
  if include_pluto then table.insert(planets, 'Pluto') end
  for _, planet in ipairs(planets) do
    if planet == earth then print('Hello, world!') end
  end
end
visit_planets(earth, pluto_is_a_planet)
```

## Perl

```perl
use strict;
use warnings;
my $earth = 'Earth';
my $pluto_is_a_planet = 0;
sub visit_planets {
    my ($earth, $include_pluto) = @_;
    my @planets = ('Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune');
    push @planets, 'Pluto' if $include_pluto;
    for my $planet (@planets) {
        print "Hello, world!\n" if $planet eq $earth;
    }
}
visit_planets($earth, $pluto_is_a_planet);
```

## R

```r
earth <- 'Earth'
pluto_is_a_planet <- FALSE
visit_planets <- function(earth, include_pluto) {
  planets <- c('Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune')
  if (include_pluto) planets <- c(planets, 'Pluto')
  for (planet in planets) {
    if (planet == earth) cat('Hello, world!\n')
  }
}
visit_planets(earth, pluto_is_a_planet)
```

## Objective-C

```objectivec
#import <Foundation/Foundation.h>

void visitPlanets(NSString *earth, BOOL includePluto) {
    NSMutableArray<NSString *> *planets = [@[@"Mercury", @"Venus", earth, @"Mars", @"Jupiter", @"Saturn", @"Uranus", @"Neptune"] mutableCopy];
    if (includePluto) [planets addObject:@"Pluto"];
    for (NSString *planet in planets)
        if ([planet isEqualToString:earth]) NSLog(@"Hello, world!");
}
int main(void) {
    @autoreleasepool {
        NSString *earth = @"Earth";
        BOOL plutoIsAPlanet = NO;
        visitPlanets(earth, plutoIsAPlanet);
    }
    return 0;
}
```

## Visual Basic .NET

```vbnet
Imports System
Imports System.Collections.Generic

Module SolarSystem
    Sub VisitPlanets(earth As String, includePluto As Boolean)
        Dim planets As New List(Of String) From {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"}
        If includePluto Then planets.Add("Pluto")
        For Each planet In planets
            If planet = earth Then Console.WriteLine("Hello, world!")
        Next
    End Sub
    Sub Main()
        Dim earth As String = "Earth"
        Dim plutoIsAPlanet As Boolean = False
        VisitPlanets(earth, plutoIsAPlanet)
    End Sub
End Module
```

## WebAssembly text

WebAssembly relies on a host to display text. This module imports a `hello` function, iterates over planet IDs 0 through 7, conditionally adds Pluto as ID 8, and calls `hello` for Earth, ID 2.

```wasm
(module
  (import "env" "hello" (func $hello)) ;; Host prints: Hello, world!
  (global $earth i32 (i32.const 2))
  (func (export "visit") (param $pluto_is_a_planet i32)
    (local $planet i32) (local $count i32)
    i32.const 8
    local.get $pluto_is_a_planet
    i32.eqz i32.eqz
    i32.add
    local.set $count
    (block $done
      (loop $next
        local.get $planet local.get $count i32.ge_u br_if $done
        local.get $planet global.get $earth i32.eq
        if call $hello end
        local.get $planet i32.const 1 i32.add local.set $planet
        br $next))))
```

## JSON

```json
{
  "planets": ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"],
  "optionalPlanet": { "name": "Pluto", "includeIfPlanet": false },
  "greeting": { "planet": "Earth", "message": "Hello, world!" }
}
```

## Shell session

```shell
$ earth=Earth
$ pluto_is_a_planet=false
$ visit_planets() { local -a planets=(Mercury Venus "$1" Mars Jupiter Saturn Uranus Neptune); if "$2"; then planets+=(Pluto); fi; for planet in "${planets[@]}"; do if [[ "$planet" == "$1" ]]; then echo 'Hello, world!'; fi; done; }
$ visit_planets "$earth" "$pluto_is_a_planet"
Hello, world!
```

## HTML / XML

```html
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Solar system</title></head>
  <body>
    <h1>Planets</h1>
    <p data-planet="Earth">Hello, world!</p>
    <ul><li>Mercury</li><li>Venus</li><li>Earth</li><li>Mars</li></ul>
  </body>
</html>
```

## CSS

```css
.solar-system { display: flex; gap: 1rem; }
.planet { color: #5279b5; border-radius: 50%; }
.planet[data-name="Earth"] { color: #238b57; font-weight: 700; }
.planet[data-name="Pluto"] { opacity: 0.6; }
```

## SCSS

```scss
$earth: #238b57;
.solar-system {
  display: flex;
  .planet { color: #5279b5; &[data-name="Earth"] { color: $earth; } }
}
```

## Less

```less
@earth: #238b57;
.solar-system {
  display: flex;
  .planet { color: #5279b5; &[data-name="Earth"] { color: @earth; } }
}
```

## SQL

This query uses a common table expression and a Boolean parameter. PostgreSQL syntax is shown.

```sql
WITH settings AS (
  SELECT 'Earth'::text AS earth, :pluto_is_a_planet::boolean AS pluto_is_a_planet
), planets(name, position) AS (
  VALUES ('Mercury', 1), ('Venus', 2), ((SELECT earth FROM settings), 3), ('Mars', 4),
         ('Jupiter', 5), ('Saturn', 6), ('Uranus', 7), ('Neptune', 8)
), selected AS (
  SELECT name, position FROM planets
  UNION ALL SELECT 'Pluto', 9 WHERE (SELECT pluto_is_a_planet FROM settings)
)
SELECT name, CASE WHEN name = (SELECT earth FROM settings) THEN 'Hello, world!' END AS greeting
FROM selected ORDER BY position;
```

## YAML

```yaml
solar_system:
  planets: [Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune]
  optional_planet:
    name: Pluto
    include_if_planet: false
  greeting:
    planet: Earth
    message: "Hello, world!"
```

## INI / TOML

```ini
[solar_system]
planets = Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune
pluto_is_a_planet = false

[greeting]
planet = Earth
message = Hello, world!
```

```toml
[solar_system]
planets = ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
pluto_is_a_planet = false

[greeting]
planet = "Earth"
message = "Hello, world!"
```

## Markdown source

````markdown
# Solar system

Earth says **Hello, world!**

```python
earth = 'Earth'
pluto_is_a_planet = False

def visit_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

visit_planets(earth, pluto_is_a_planet)
```

- Eight planets orbit the Sun.
- Pluto is a dwarf planet.
````

## Diff / patch

```diff
diff --git a/planets.txt b/planets.txt
--- a/planets.txt
+++ b/planets.txt
@@ -1,3 +1,4 @@
 Mercury
 Venus
 Earth
+Pluto (optional)
```

## GraphQL

This is a sample operation against a hypothetical schema that accepts an `includePluto` argument.

```graphql
query SolarSystem($includePluto: Boolean! = false) {
  planets(includePluto: $includePluto) {
    name
    greeting
  }
}
```

## Makefile

The recipe uses Bash at `/bin/bash`. Recipe lines begin with tabs.

```makefile
SHELL := /bin/bash
EARTH := Earth
PLUTO_IS_A_PLANET := false

.PHONY: hello
hello:
	@visit_planets() { \
	  local -a planets=(Mercury Venus "$$1" Mars Jupiter Saturn Uranus Neptune); \
	  if "$$2"; then planets+=(Pluto); fi; \
	  for planet in "$${planets[@]}"; do \
	    if [[ "$$planet" == "$$1" ]]; then echo 'Hello, world!'; fi; \
	  done; \
	}; visit_planets "$(EARTH)" "$(PLUTO_IS_A_PLANET)"
```

## PHP template

```php-template
<?php
$earth = 'Earth';
$plutoIsAPlanet = false;
function renderPlanets(string $earth, bool $includePluto): void {
    $planets = ['Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    if ($includePluto) $planets[] = 'Pluto';
    foreach ($planets as $planet) {
        $name = htmlspecialchars($planet, ENT_QUOTES, 'UTF-8');
        $greeting = $planet === $earth ? ': Hello, world!' : '';
        echo "<li>$name$greeting</li>\n";
    }
}
?>
<ul>
  <?php renderPlanets($earth, $plutoIsAPlanet); ?>
</ul>
```

## Python console

```python-repl
>>> earth = 'Earth'
>>> pluto_is_a_planet = False
>>> def visit_planets(earth, include_pluto):
...     planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
...     if include_pluto: planets.append('Pluto')
...     for planet in planets:
...         if planet == earth: print('Hello, world!')
...
>>> visit_planets(earth, pluto_is_a_planet)
Hello, world!
```

## Assembly

```asm
        .intel_syntax noprefix
        .set    INCLUDE_PLUTO, 0
        .data
planets: .quad mercury, venus, earth, mars, jupiter, saturn, uranus, neptune, pluto
hello:  .asciz  "Hello, world!"
        .text
        .globl  visit_planets
visit_planets:                          # rdi = Earth, rsi = how many to visit
        push    rbx
        push    r12
        push    r13
        mov     r12, rdi
        mov     r13, rsi
        xor     ebx, ebx
next:   lea     rax, [rip+planets]
        cmp     r12, qword ptr [rax+rbx*8]
        jne     skip                    # not Earth
        lea     rdi, [rip+hello]
        call    puts
skip:   inc     rbx
        cmp     rbx, r13
        jb      next
        pop     r13
        pop     r12
        pop     rbx
        ret
```

## Directory tree

```tree
MarkdownVision/
├── README.md
├── LICENSE
├── package.json
├── release-feed.json
├── src/
│   ├── web/                  # the interface every build shares
│   │   ├── index.html
│   │   ├── app.js
│   │   ├── code-highlighting.js
│   │   ├── styles.css
│   │   ├── fonts/
│   │   └── vendor/
│   └── electron/
│       ├── main.cjs
│       └── preload.cjs
├── native-cpp/               # Windows host
│   ├── MarkdownVision.cpp
│   ├── WebViewHost.cpp
│   ├── PdfJoin.h
│   ├── MarkdownVision.ico
│   └── build.bat
├── native-tauri/             # macOS and Linux host
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── bridge.js
│   ├── src/
│   │   ├── main.rs
│   │   └── updater.rs
│   └── icons/
├── tools/
│   ├── stage-tauri.cjs
│   ├── build-arch-package.sh
│   └── qa/
├── tests/
│   └── fixtures/
├── docs/
│   ├── LOCALIZATION.md
│   ├── desktop-bridge-contract.md
│   └── markdown-vision-reading.png
└── dist/                     # build output, git-ignored
```

## Explicitly uncolored text

```plaintext
The Earth is our home. Hello, world!
Pluto is included only if the optional planet switch is enabled.
```

## Automatic language detection

This unlabeled code block lets Markdown Vision choose a language. Automatic detection can leave ambiguous examples uncolored; the language menu can always be used to choose one.

```
earth = 'Earth'
pluto_is_a_planet = False

def greet_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

greet_planets(earth, pluto_is_a_planet)
```
