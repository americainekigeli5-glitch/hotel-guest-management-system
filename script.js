
const API_HOST = window.location.hostname || "localhost";
const API_URL = `http://${API_HOST}:3000`;

// Handle guest registration
const guestForm = document.getElementById("guestForm");

if (guestForm) {
    guestForm.addEventListener("submit", async function (event) {
        event.preventDefault();

        const message = document.getElementById("message");
        const submitButton = guestForm.querySelector(
            'button[type="submit"]'
        );

        // Collect guest information
        const fullName = document.getElementById("full_name").value.trim();
        const email = document.getElementById("email").value.trim();
        const phone = document.getElementById("phone").value.trim();
        const gender = document.getElementById("gender").value;
        const address = document.getElementById("address").value.trim();

        // Validate required fields
        if (!fullName || !email || !phone) {
            message.textContent =
                "Please complete all required guest information.";
            message.style.color = "red";
            return;
        }

        const guestData = {
            full_name: fullName,
            email: email,
            phone: phone,
            gender: gender,
            address: address
        };

        try {
            if (submitButton) {
                submitButton.disabled = true;
                submitButton.textContent = "Registering...";
            }

            message.textContent = "";

            const response = await fetch(`${API_URL}/api/guests`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(guestData)
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(
                    result.message ||
                    result.error ||
                    "Guest registration failed."
                );
            }

            message.textContent =
                result.message || "Guest registered successfully.";

            message.style.color = "green";

            guestForm.reset();

        } catch (error) {
            console.error("Guest registration error:", error);

            message.textContent =
                error.message || "Unable to register guest.";

            message.style.color = "red";

        } finally {
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = "Register Guest";
            }
        }
    });
}
